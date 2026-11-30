// Conferência das faturas de um cartão: quanto o SISTEMA somou (compras lançadas no período)
// x quanto o BANCO cobrou (fatura informada/paga, ou boleto/notificação da fatura).
// A diferença mostra o que faltou lançar (notificação que não chegou, compra antiga...).

import { CAT_CARTAO, hoje, pessoas } from './config.js';
import { SQL_LANCAMENTOS, temDatas, periodoFatura, dataVencimento, dataFechamento, mesAnterior, proxMes } from './calculo.js';
import { erro } from './erros.js';
import { paraCentavos } from './lancamentos.js';

const RE_MES = /^\d{4}-\d{2}$/;
const somar = (l) => l.reduce((t, x) => t + (x.valor || 0), 0);
const dif = (a, b) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 864e5;

async function cartao(env, id) {
  const c = await env.DB.prepare('SELECT * FROM cartoes WHERE id=?1').bind(id).first();
  if (!c) erro(404, 'Cartão não encontrado');
  return c;
}

/** Período e datas da fatura que fecha no mês f (cartão sem datas: o mês inteiro das compras). */
function datasFatura(c, f) {
  if (temDatas(c)) {
    const [ini, fim] = periodoFatura(c, f);
    return { inicio: ini, fim, fecha: dataFechamento(c, f), vence: dataVencimento(c, f) };
  }
  return { inicio: `${f}-01`, fim: `${proxMes(f)}-01`, fecha: `${proxMes(f)}-01`, vence: null };
}

export async function faturasDoCartao(env, id) {
  const c = await cartao(env, id);
  const h = hoje();
  // fechamentos: 6 meses para trás até o próximo mês
  const meses = [];
  for (let m = proxMes(h.slice(0, 7)), i = 0; i < 8; i++, m = mesAnterior(m)) meses.unshift(m);
  const per = meses.map((f) => ({ f, ...datasFatura(c, f) }));
  const [compras, lancFat, boletos] = await env.DB.batch([
    env.DB.prepare(
      `${SQL_LANCAMENTOS} WHERE l.cartao_id=?1 AND l.tipo='gasto' AND l.categoria <> ?2 AND l.data >= ?3 AND l.data < ?4 ORDER BY l.data DESC, l.id DESC`
    ).bind(id, CAT_CARTAO, per[0].inicio, per[per.length - 1].fim),
    env.DB.prepare(`SELECT * FROM lancamentos WHERE cartao_id=?1 AND categoria=?2 AND competencia IN (${meses.map(() => '?').join(',')})`).bind(
      id,
      CAT_CARTAO,
      ...meses
    ),
    env.DB.prepare(`SELECT * FROM boletos WHERE cartao_id=?1 AND tipo='fatura' AND status <> 'ignorado'`).bind(id),
  ]);
  const usados = new Set();
  const faturas = per.map((p) => {
    const itens = compras.results.filter((l) => l.data >= p.inicio && l.data < p.fim);
    const lanc = lancFat.results.filter((l) => l.competencia === p.f);
    const bol = boletos.results.find(
      (b) => !usados.has(b.id) && b.vencimento && (p.vence ? dif(b.vencimento, p.vence) <= 10 : b.vencimento.slice(0, 7) === proxMes(p.f))
    );
    if (bol) usados.add(bol.id);
    let banco = null;
    if (lanc.length) banco = { valor: somar(lanc), fonte: 'informada', pago: lanc.every((l) => l.pago), ids: lanc.map((l) => l.id) };
    else if (bol) banco = { valor: bol.valor, fonte: bol.origem === 'notificacao' ? 'notificação do banco' : 'boleto', pago: bol.status === 'pago', boleto_id: bol.id, confirmar: true };
    const sistema = somar(itens);
    const vence = p.vence || bol?.vencimento || null;
    return {
      mes: p.f,
      inicio: p.inicio,
      fim: p.fim,
      fecha: p.fecha,
      vence,
      aberta: p.fecha > h,
      sistema,
      qtd: itens.length,
      banco,
      diferenca: banco ? banco.valor - sistema : 0,
      compras: itens,
    };
  });
  // só as que têm movimento, mais a aberta atual
  const lista = faturas.filter((x, i) => x.qtd || x.banco || (x.aberta && !faturas.slice(0, i).some((y) => y.aberta)));
  const atual = Math.max(0, lista.findIndex((x) => x.vence ? x.vence >= h : x.aberta));
  return { cartao: { id: c.id, nome: c.nome, dia_vencimento: c.dia_vencimento, dia_fechamento: c.dia_fechamento, tem_datas: temDatas(c) }, faturas: lista, atual };
}

/**
 * Informa (ou corrige) o valor que o banco cobrou na fatura que fecha no mês f.
 * Vira a "fatura" do cartão: a diferença para as compras lançadas entra nos totais como não detalhado.
 * valor vazio/zero = apaga o valor informado.
 */
export async function informarFatura(env, id, f, { valor, quem }) {
  if (!RE_MES.test(f || '')) erro(400, 'Mês inválido');
  const c = await cartao(env, id);
  const v = paraCentavos(valor);
  const existentes = (
    await env.DB.prepare('SELECT id, pago FROM lancamentos WHERE cartao_id=?1 AND categoria=?2 AND competencia=?3 ORDER BY id').bind(id, CAT_CARTAO, f).all()
  ).results;
  if (!(v > 0)) {
    if (existentes.length) await env.DB.batch(existentes.map((l) => env.DB.prepare('DELETE FROM lancamentos WHERE id=?1').bind(l.id)));
    return { ok: true };
  }
  if (existentes.length) {
    const ops = [env.DB.prepare('UPDATE lancamentos SET valor=?1 WHERE id=?2').bind(v, existentes[0].id)];
    for (const l of existentes.slice(1)) ops.push(env.DB.prepare('DELETE FROM lancamentos WHERE id=?1').bind(l.id));
    await env.DB.batch(ops);
    return { ok: true, id: existentes[0].id };
  }
  const d = datasFatura(c, f);
  const data = [d.fecha, hoje()].sort()[0]; // data do lançamento: o fechamento (ou hoje, se ainda não fechou)
  const r = await env.DB.prepare(
    `INSERT INTO lancamentos (tipo, data, descricao, categoria, valor, quem, pagamento, origem, cartao_id, pago, competencia)
     VALUES ('gasto', ?1, ?2, ?3, ?4, ?5, '', 'manual', ?6, 0, ?7) RETURNING id`
  )
    .bind(data, `Fatura ${c.nome}`, CAT_CARTAO, v, pessoas(env).includes(quem) ? quem : '', id, f)
    .first();
  return { ok: true, id: r.id };
}
