// Resumo "por pagamento" (regime de caixa): quanto sai da conta em cada mês.
//  - compras no CRÉDITO (com cartão cadastrado) não entram no mês da compra;
//  - cada cartão entra uma vez, como FATURA, no mês do vencimento:
//      fatura já paga/lançada  >  boleto da fatura (a pagar)  >  previsão (soma das compras do período);
//  - Pix, débito, dinheiro, contas fixas e receitas entram normalmente no mês;
//  - boletos comuns em aberto que vencem no mês entram como "a pagar".

import { CAT_CARTAO } from './config.js';
import {
  carregarMes,
  ehFatura,
  temDatas,
  periodoFatura,
  dataVencimento,
  mesAnterior,
  proxMes,
  fixasDoMes,
  escolhasFaturas,
} from './calculo.js';

export const CAT_CARTOES = 'Cartões';

const somar = (l) => l.reduce((t, x) => t + (x.valor || 0), 0);
const noMes = (iso, mes) => Boolean(iso) && iso.startsWith(mes);
const dif = (a, b) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 864e5;

export async function resumirPagamento(env, mes) {
  const db = env.DB;
  const { L, F, C } = await carregarMes(env, mes);
  const ant = mesAnterior(mes);
  const [faturasLanc, boletos] = await db.batch([
    db
      .prepare(`SELECT * FROM lancamentos WHERE categoria=?1 AND competencia IN (?2, ?3, ?4)`)
      .bind(CAT_CARTAO, ant, mes, mes),
    db
      .prepare(
        `SELECT * FROM boletos WHERE status <> 'ignorado' AND vencimento >= ?1 AND vencimento < ?2`
      )
      .bind(`${mes}-01`, `${proxMes(mes)}-01`),
  ]);

  const doMes = (l) => l.data >= `${mes}-01` && l.data < `${proxMes(mes)}-01`;
  const receitas = L.filter((l) => l.tipo === 'receita' && doMes(l));
  const cartaoIds = new Set(C.map((c) => c.id));
  // gasto que sai na hora: tudo que não é fatura nem compra num cartão cadastrado
  const naHora = L.filter((l) => l.tipo === 'gasto' && !ehFatura(l) && doMes(l) && !(l.cartao_id && cartaoIds.has(l.cartao_id)));
  const fixas = fixasDoMes(F, mes);

  // ---- faturas que vencem no mês ----
  const bolFatura = boletos.results.filter((b) => b.tipo === 'fatura');
  const usados = new Set();
  const faturas = [];
  const escolhas = await escolhasFaturas(db, [ant, mes]);
  for (const c of C) {
    const compras = c._compras || [];
    // fechamentos candidatos cuja fatura vence neste mês
    const fechamentos = temDatas(c)
      ? [ant, mes].filter((f) => {
          const v = dataVencimento(c, f);
          return v ? noMes(v, mes) : f === ant;
        })
      : [ant]; // sem datas: fatura das compras do mês anterior
    for (const f of fechamentos) {
      const [ini, fim] = temDatas(c) ? periodoFatura(c, f) : [`${f}-01`, `${proxMes(f)}-01`];
      const doPeriodo = compras.filter((l) => l.data >= ini && l.data < fim);
      const previsto = somar(doPeriodo);
      const vence = temDatas(c) ? dataVencimento(c, f) : null;
      const lanc = faturasLanc.results.filter((l) => l.cartao_id === c.id && l.competencia === f);
      const bol = bolFatura.find(
        (b) => b.cartao_id === c.id && !usados.has(b.id) && (!vence || !b.vencimento || dif(b.vencimento, vence) <= 10)
      );
      if (bol) usados.add(bol.id);
      // valor do banco (se chegou): fatura informada/paga ou boleto da fatura
      const banco = lanc.length ? somar(lanc) : bol ? bol.valor : null;
      const paga = (lanc.length && lanc.every((l) => l.pago)) || bol?.status === 'pago';
      // padrão: o que o sistema somou; o do banco só quando você escolhe "Banco" na conferência
      const usarBanco = banco !== null && escolhas[`${c.id}|${f}`] === 'banco';
      const valor = usarBanco ? banco : previsto;
      const situacao = paga ? 'paga' : banco !== null ? 'a pagar' : 'prevista';
      if (!valor && banco === null) continue;
      const porCat = {};
      for (const l of doPeriodo) porCat[l.categoria] = (porCat[l.categoria] || 0) + l.valor;
      faturas.push({
        cartao_id: c.id,
        cartao: c.nome,
        valor,
        situacao,
        usar: usarBanco ? 'banco' : 'sistema',
        banco,
        mes_fatura: f,
        vence: bol?.vencimento || vence,
        compras: previsto,
        qtd: doPeriodo.length,
        por_categoria: Object.entries(porCat)
          .map(([categoria, total]) => ({ categoria, total }))
          .sort((a, b) => b.total - a.total),
      });
    }
  }
  // boleto de fatura que não casou com nenhum cartão/período: entra assim mesmo
  for (const b of bolFatura) {
    if (usados.has(b.id)) continue;
    const c = C.find((x) => x.id === b.cartao_id);
    // sem compras no período casado: só entra no total se a fatura daquele mês estiver em "Banco"
    const fb = b.vencimento ? b.vencimento.slice(0, 7) : mes;
    const usar = Object.entries(escolhas).some(([k, v]) => k.startsWith(`${b.cartao_id}|`) && v === 'banco') ? 'banco' : 'sistema';
    faturas.push({ cartao_id: b.cartao_id, cartao: c?.nome || b.descricao, valor: usar === 'banco' ? b.valor : 0, banco: b.valor, usar, situacao: b.status === 'pago' ? 'paga' : 'a pagar', vence: b.vencimento, compras: 0, qtd: 0, por_categoria: [], mes_fatura: fb });
  }
  faturas.sort((a, b) => b.valor - a.valor);

  // boletos comuns em aberto que vencem no mês (os pagos já viraram lançamento)
  const bolContas = boletos.results.filter((b) => b.tipo === 'conta' && b.status === 'aberto');

  // ---- categorias ----
  const cat = {};
  const add = (k, v) => (cat[k] = (cat[k] || 0) + v);
  for (const l of naHora) add(l.categoria, l.valor);
  for (const f of fixas) add(f.categoria, f.valor);
  for (const b of bolContas) add(b.categoria, b.valor);
  const totalCartoes = somar(faturas);
  if (totalCartoes) add(CAT_CARTOES, totalCartoes);
  const categorias = Object.entries(cat)
    .filter(([, v]) => v > 0)
    .map(([categoria, total]) => ({ categoria, total, cartoes: categoria === CAT_CARTOES }))
    .sort((a, b) => b.total - a.total);

  const despesas = somar(naHora) + somar(fixas) + somar(bolContas) + totalCartoes;
  return {
    receitas: somar(receitas),
    despesas,
    saldo: somar(receitas) - despesas,
    categorias,
    faturas,
    a_pagar: somar(faturas.filter((f) => f.situacao !== 'paga')) + somar(bolContas),
  };
}
