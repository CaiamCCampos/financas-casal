import * as G from './graficos.js';
// Finanças do Casal — app web (sem framework)

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

// ---------- armazenamento local (pode falhar em navegação privada) ----------
const guardar = {
  ler(k) { try { return localStorage.getItem(k); } catch { return null; } },
  gravar(k, v) { try { localStorage.setItem(k, v); } catch { /* sem persistência */ } },
  apagar(k) { try { localStorage.removeItem(k); } catch { /* idem */ } },
};

const estado = {
  pin: guardar.ler('pin') || '',
  quem: guardar.ler('quem') || '',
  mes: '',
  config: null,
  filtro: 'todos',
  aba: 'lancar',
};

// ---------- formatação ----------
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const reais = (centavos) => moeda.format((centavos || 0) / 100);
const paraCampo = (centavos) => (centavos / 100).toFixed(2).replace('.', ',');
const nomeMes = (mes) => {
  const [a, m] = mes.split('-').map(Number);
  const t = new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const dataBR = (d) => {
  const [a, m, dia] = d.split('-').map(Number);
  return new Date(a, m - 1, dia).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' });
};
const somarMes = (mes, n) => {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(a, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let avisoTimer;
function aviso(msg) {
  const el = $('#aviso');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => (el.hidden = true), 3200);
}

// ---------- API ----------
async function api(caminho, { metodo = 'GET', corpo, form } = {}) {
  const headers = { 'x-pin': estado.pin };
  let body;
  if (form) body = form;
  else if (corpo !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(corpo);
  }
  const r = await fetch(caminho, { method: metodo, headers, body });
  if (r.status === 401) {
    sair();
    throw new Error('Digite o PIN de novo.');
  }
  const tipo = r.headers.get('content-type') || '';
  const dados = tipo.includes('json') ? await r.json() : await r.blob();
  if (!r.ok) throw new Error(dados.erro || 'Algo deu errado.');
  return dados;
}

// ---------- entrada ----------
function sair() {
  estado.pin = '';
  guardar.apagar('pin');
  $('#app').hidden = true;
  $('#tela-pin').hidden = false;
}

$('#form-pin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pin = $('#pin').value.trim();
  $('#pin-erro').textContent = '';
  try {
    const r = await fetch('/api/entrar', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin }),
    });
    if (!r.ok) throw new Error((await r.json()).erro || 'PIN incorreto');
    estado.pin = pin;
    guardar.gravar('pin', pin);
    $('#pin').value = '';
    await iniciar();
  } catch (err) {
    $('#pin-erro').textContent = err.message;
  }
});

async function iniciar() {
  try {
    estado.config = await api('/api/config');
  } catch {
    sair();
    return;
  }
  estado.mes = estado.mes || estado.config.hoje.slice(0, 7);
  if (!estado.config.pessoas.includes(estado.quem)) estado.quem = '';
  $('#tela-pin').hidden = true;
  $('#app').hidden = false;
  montarFormManual();
  atualizarMes();
  if (!estado.quem) abrirConfig();
  lerCompartilhado();
}

// ---------- formulário de lançamento (reutilizado) ----------
function opcoes(select, lista, valor, vazio) {
  select.innerHTML =
    (vazio !== undefined ? `<option value="">${esc(vazio)}</option>` : '') +
    lista.map((o) => `<option${o === valor ? ' selected' : ''}>${esc(o)}</option>`).join('');
}

function criarFormLanc(destino, v = {}) {
  const c = estado.config;
  destino.innerHTML = '';
  destino.append($('#tpl-form-lanc').content.cloneNode(true));
  const f = destino.querySelector('.form-lanc');
  if (v.conta_fixa) {
    // comprovante com mensagem de conta fixa: dá baixa nela em vez de lançar gasto
    f.dataset.contaFixa = JSON.stringify(v.conta_fixa);
    const aviso = document.createElement('label');
    aviso.className = 'conta-fixa-aviso';
    aviso.innerHTML = `<input type="checkbox" name="usar_conta_fixa" checked> 🏠 Dar baixa na conta fixa <b>${esc(v.conta_fixa.nome)}</b> (não vira gasto novo)`;
    f.prepend(aviso);
  }
  const nome = 'tipo-' + Math.random().toString(36).slice(2);
  $$('input[name=tipo]', f).forEach((r) => (r.name = nome));

  const aplicarTipo = (tipo, categoria) => {
    f.dataset.tipo = tipo;
    $(`input[value=${tipo}]`, f).checked = true;
    const sel = $('[name=categoria]', f);
    opcoes(sel, tipo === 'receita' ? c.categorias_receita : c.categorias, categoria);
    if (tipo === 'gasto') {
      // fatura de cartão: categoria do sistema, mostrada com nome mais claro
      sel.append(new Option('💳 Fatura de cartão', c.cat_cartao, false, categoria === c.cat_cartao));
    }
    if (categoria && ![...sel.options].some((o) => o.value === categoria)) {
      sel.append(new Option(categoria, categoria, false, true)); // categoria removida, mas o lançamento antigo usa
    }
  };
  aplicarTipo(v.tipo || 'gasto', v.categoria);
  $$(`input[name=${nome}]`, f).forEach((r) => r.addEventListener('change', () => aplicarTipo(r.value)));

  $('[name=valor]', f).value = v.valor != null ? paraCampo(Math.round(v.valor * 100)) : '';
  $('[name=data]', f).value = v.data || c.hoje;
  $('[name=descricao]', f).value = v.descricao || '';
  opcoes($('[name=quem]', f), c.pessoas, v.quem || estado.quem);
  opcoes($('[name=pagamento]', f), c.pagamentos, v.pagamento, '—');

  // Cartão: aparece para fatura ou compra no crédito
  const selCartao = $('[name=cartao]', f);
  const nomes = c.cartoes.map((x) => x.nome);
  if (v.cartao && !nomes.includes(v.cartao)) nomes.push(v.cartao); // cartão novo dito no áudio
  selCartao.innerHTML =
    '<option value="">—</option>' +
    nomes.map((n) => `<option${n === v.cartao ? ' selected' : ''}>${esc(n)}</option>`).join('') +
    '<option value="__novo">+ Outro cartão…</option>';
  const atualizarCartao = () => {
    const tipo = f.dataset.tipo;
    const cat = $('[name=categoria]', f).value;
    const pag = $('[name=pagamento]', f).value;
    const mostra = tipo === 'gasto' && (cat === c.cat_cartao || pag === 'Crédito');
    $('.campo-cartao', f).hidden = !mostra;
    $('.cartao-novo', f).hidden = !(mostra && selCartao.value === '__novo');
    if (cat === c.cat_cartao) $('[name=pagamento]', f).closest('label').style.visibility = 'hidden';
    else $('[name=pagamento]', f).closest('label').style.visibility = '';
    $('.campo-competencia', f).hidden = !(tipo === 'gasto' && cat === c.cat_cartao);
  };
  if (v.competencia) $('[name=competencia]', f).value = v.competencia;
  f.addEventListener('change', atualizarCartao);
  atualizarCartao();
  return f;
}

function lerFormLanc(f, origem = 'manual') {
  const tipo = $('input[type=radio]:checked', f).value;
  const valor = $('[name=valor]', f).value.trim();
  if (!valor) throw new Error('Informe o valor.');
  return {
    tipo,
    valor,
    data: $('[name=data]', f).value,
    descricao: $('[name=descricao]', f).value.trim(),
    categoria: $('[name=categoria]', f).value,
    quem: $('[name=quem]', f).value,
    pagamento: tipo === 'gasto' ? $('[name=pagamento]', f).value : '',
    cartao: lerCartao(f, tipo),
    cartao_novo: tipo === 'gasto' && !$('.campo-cartao', f).hidden && $('[name=cartao]', f).value === '__novo',
    competencia: $('.campo-competencia', f).hidden ? null : $('[name=competencia]', f).value || null,
    origem,
    conta_fixa: f.dataset.contaFixa && $('[name=usar_conta_fixa]', f)?.checked ? JSON.parse(f.dataset.contaFixa) : undefined,
  };
}

function lerCartao(f, tipo) {
  if (tipo !== 'gasto' || $('.campo-cartao', f).hidden) return '';
  const v = $('[name=cartao]', f).value;
  const cartao = v === '__novo' ? $('[name=cartao_novo]', f).value.trim() : v;
  if (!cartao && $('[name=categoria]', f).value === estado.config.cat_cartao) {
    throw new Error('Escolha de qual cartão é a fatura.');
  }
  return cartao;
}

function montarFormManual() {
  const slot = $('#form-manual-slot');
  const form = document.createElement('form');
  slot.replaceChildren(form);
  const f = criarFormLanc(form);
  const btn = document.createElement('button');
  btn.className = 'btn primario';
  btn.textContent = 'Salvar';
  form.append(btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      btn.disabled = true;
      await api('/api/lancamentos', { metodo: 'POST', corpo: lerFormLanc(f) });
      aviso('Lançado ✔');
      montarFormManual();
      recarregar();
    } catch (err) {
      aviso(err.message);
    } finally {
      btn.disabled = false;
    }
  });
}

// ---------- captura: foto, áudio, texto ----------
function processando(msg) {
  $('#processando').hidden = !msg;
  if (msg) $('#processando-txt').textContent = msg;
}

async function enviarParaIA(form, msg) {
  form.append('quem', estado.quem);
  processando(msg);
  try {
    const r = await api('/api/ia/extrair', { metodo: 'POST', form });
    mostrarRascunho(r);
  } catch (err) {
    aviso(err.message);
  } finally {
    processando('');
  }
}

/** Reduz a foto para no máx. 1600px e JPEG, pra subir rápido no 4G. */
async function reduzirImagem(arquivo) {
  try {
    const bmp = await createImageBitmap(arquivo);
    const escala = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * escala);
    canvas.height = Math.round(bmp.height * escala);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.82));
  } catch {
    return arquivo;
  }
}

/** Foto, print ou PDF de comprovante viram rascunho. */
async function processarArquivo(arquivo) {
  if (!arquivo) return;
  const form = new FormData();
  form.append('tipo', 'arquivo');
  if (arquivo.type === 'application/pdf') {
    form.append('arquivo', arquivo, 'comprovante.pdf');
    return enviarParaIA(form, 'Lendo o comprovante…');
  }
  if (!arquivo.type.startsWith('image/')) return aviso('Envie uma imagem ou um PDF.');
  processando('Preparando a imagem…');
  form.append('arquivo', await reduzirImagem(arquivo), 'foto.jpg');
  enviarParaIA(form, 'Lendo a imagem…');
}

for (const id of ['#input-camera', '#input-anexo']) {
  $(id).addEventListener('change', (e) => {
    const arquivo = e.target.files[0];
    e.target.value = '';
    processarArquivo(arquivo);
  });
}

/** Arquivo recebido pelo menu Compartilhar do celular (ver sw.js). */
async function lerCompartilhado() {
  if (!location.search.includes('compartilhado')) return;
  history.replaceState(null, '', '/');
  try {
    const cache = await caches.open('compartilhado');
    const resp = await cache.match('/compartilhado/arquivo');
    const texto = await cache.match('/compartilhado/texto');
    await cache.delete('/compartilhado/arquivo');
    await cache.delete('/compartilhado/texto');
    if (resp) {
      const blob = await resp.blob();
      return processarArquivo(new File([blob], 'compartilhado', { type: resp.headers.get('content-type') || blob.type }));
    }
    const t = texto ? (await texto.text()).trim() : '';
    if (t) {
      const form = new FormData();
      form.append('tipo', 'texto');
      form.append('texto', t);
      enviarParaIA(form, 'Entendendo…');
    }
  } catch {
    aviso('Não consegui abrir o que foi compartilhado.');
  }
}

$('#btn-texto').addEventListener('click', () => {
  const f = $('#form-texto');
  f.hidden = !f.hidden;
  if (!f.hidden) $('#texto-livre').focus();
});

$('#form-texto').addEventListener('submit', (e) => {
  e.preventDefault();
  const texto = $('#texto-livre').value.trim();
  if (!texto) return;
  const form = new FormData();
  form.append('tipo', 'texto');
  form.append('texto', texto);
  $('#texto-livre').value = '';
  $('#form-texto').hidden = true;
  enviarParaIA(form, 'Entendendo…');
});

let gravador = null;
let limiteGravacao;
$('#btn-audio').addEventListener('click', async () => {
  const btn = $('#btn-audio');
  if (gravador) {
    gravador.stop();
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    aviso('Este navegador não grava áudio. Use o microfone do teclado no campo Texto.');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ['audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const partes = [];
    gravador = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    gravador.ondataavailable = (ev) => ev.data.size && partes.push(ev.data);
    gravador.onstop = () => {
      clearTimeout(limiteGravacao);
      stream.getTracks().forEach((t) => t.stop());
      btn.classList.remove('gravando');
      $('#audio-rotulo').textContent = 'Áudio';
      const tipo = gravador.mimeType || mime || 'audio/webm';
      gravador = null;
      const blob = new Blob(partes, { type: tipo });
      if (blob.size < 1000) return aviso('Áudio muito curto.');
      const form = new FormData();
      form.append('tipo', 'audio');
      form.append('arquivo', blob, 'audio.' + (tipo.includes('mp4') ? 'm4a' : tipo.includes('ogg') ? 'ogg' : 'webm'));
      enviarParaIA(form, 'Ouvindo o áudio…');
    };
    gravador.start();
    btn.classList.add('gravando');
    $('#audio-rotulo').textContent = 'Parar';
    limiteGravacao = setTimeout(() => gravador?.stop(), 120000);
  } catch {
    aviso('Sem permissão para usar o microfone.');
  }
});

function mostrarRascunho(r) {
  const area = $('#rascunhos');
  const card = document.createElement('form');
  card.className = 'cartao rascunho';
  const titulo = r.itens.length
    ? `Confira antes de salvar${r.itens.length > 1 ? ` (${r.itens.length})` : ''}`
    : 'Não encontrei valores';
  card.innerHTML =
    `<h3>${titulo}</h3>` +
    (r.transcricao ? `<p class="obs">Ouvi: “${esc(r.transcricao)}”</p>` : '') +
    (r.observacao ? `<p class="obs">${esc(r.observacao)}</p>` : '');

  const forms = r.itens.map((item) => {
    const box = document.createElement('div');
    box.className = 'item';
    card.append(box);
    return criarFormLanc(box, item);
  });

  const acoes = document.createElement('div');
  acoes.className = 'acoes';
  acoes.innerHTML =
    `<button class="btn" type="button" data-acao="descartar">Descartar</button>` +
    (forms.length ? `<button class="btn primario" type="submit">Salvar</button>` : '');
  card.append(acoes);

  $('[data-acao=descartar]', card).addEventListener('click', () => card.remove());
  card.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const corpo = forms.map((f) => lerFormLanc(f, r.origem));
      await api('/api/lancamentos', { metodo: 'POST', corpo });
      card.remove();
      const nFixas = corpo.filter((x) => x.conta_fixa).length;
      aviso(nFixas === corpo.length ? 'Conta fixa marcada como paga ✔' : corpo.length > 1 ? `${corpo.length} lançamentos salvos ✔` : 'Lançado ✔');
      if (corpo.some((x) => x.cartao)) await recarregarConfig();
      recarregar();
    } catch (err) {
      aviso(err.message);
    }
  });
  area.prepend(card);
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---------- listas ----------
let lancamentosMes = [];

function itemLanc(l) {
  const sinal = l.tipo === 'receita' ? '+' : '−';
  const detalhes = [l.categoria === estado.config.cat_cartao ? 'Fatura' : l.categoria, l.quem, l.cartao || l.pagamento]
    .filter(Boolean)
    .join(' · ');
  const fatura = l.categoria === estado.config.cat_cartao;
  return `<li class="clicavel" data-id="${l.id}">
    <div class="info"><strong>${esc(l.descricao || l.categoria)}</strong><small>${esc(detalhes)}${
      fatura ? ` <span class="selo">conferência${l.competencia ? ` · fatura de ${esc(mesCurto(l.competencia))}` : ''}</span>` : ''
    }</small></div>
    <span class="valor ${l.tipo}">${sinal} ${reais(l.valor)}</span></li>`;
}

const MESES_CURTOS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const mesCurto = (mes) => `${MESES_CURTOS[Number(mes.slice(5, 7)) - 1]}/${mes.slice(2, 4)}`;

function renderExtrato() {
  const lista = lancamentosMes.filter((l) => estado.filtro === 'todos' || l.tipo === estado.filtro);
  let html = '';
  let dia = '';
  for (const l of lista) {
    if (l.data !== dia) {
      dia = l.data;
      html += `<li class="dia">${esc(dataBR(dia))}</li>`;
    }
    html += itemLanc(l);
  }
  $('#extrato').innerHTML = html;
  $('#ultimos').innerHTML = lancamentosMes.slice(0, 6).map(itemLanc).join('');
}

async function carregarLancamentos() {
  lancamentosMes = await api(`/api/lancamentos?mes=${estado.mes}`);
  renderExtrato();
}

$('#filtros').addEventListener('click', (e) => {
  const b = e.target.closest('[data-filtro]');
  if (!b) return;
  estado.filtro = b.dataset.filtro;
  $$('#filtros .chip').forEach((c) => c.classList.toggle('ativo', c === b));
  renderExtrato();
});

for (const sel of ['#extrato', '#ultimos']) {
  $(sel).addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (li) editarLanc(lancamentosMes.find((l) => l.id === Number(li.dataset.id)));
  });
}

function editarLanc(l, aoFechar) {
  if (!l) return;
  const dlg = $('#dlg-lanc');
  const form = $('#form-lanc');
  form.innerHTML = '<h3>Editar lançamento</h3>';
  const box = document.createElement('div');
  form.append(box);
  const f = criarFormLanc(box, { ...l, valor: l.valor / 100 });
  const acoes = document.createElement('div');
  acoes.className = 'acoes';
  acoes.innerHTML = `<button class="btn perigo" value="excluir">Excluir</button>
    <button class="btn" value="cancelar" formnovalidate>Cancelar</button>
    <button class="btn primario" value="salvar">Salvar</button>`;
  form.append(acoes);
  dlg.onclose = async () => {
    try {
      if (dlg.returnValue === 'salvar') {
        await api(`/api/lancamentos/${l.id}`, { metodo: 'PUT', corpo: lerFormLanc(f) });
        aviso('Atualizado ✔');
      } else if (dlg.returnValue === 'excluir') {
        if (!confirm('Excluir este lançamento?')) return;
        await api(`/api/lancamentos/${l.id}`, { metodo: 'DELETE' });
        aviso('Excluído');
      } else return;
      recarregar();
      aoFechar?.();
    } catch (err) {
      aviso(err.message);
    }
  };
  dlg.returnValue = '';
  dlg.showModal();
}

// ---------- resumo ----------
let resumoAtual = null;

// modo do Resumo: "pagamento" (faturas no mês do vencimento) ou "compra" (no mês da compra)
estado.modo = guardar.ler('modo') || 'pagamento';
$(`#g-modo input[value=${estado.modo}]`).checked = true;
$('#g-modo').addEventListener('change', (e) => {
  estado.modo = e.target.value;
  guardar.gravar('modo', estado.modo);
  carregarResumo().catch((err) => aviso(err.message));
});

async function carregarResumo() {
  const [r, g] = await Promise.all([api(`/api/resumo?mes=${estado.mes}`), api(`/api/painel?mes=${estado.mes}&modo=${estado.modo}`)]);
  resumoAtual = r;
  renderVariaveis(r);
  renderCartoes(r);
  desenharPainel(r, g);
}

function abrirFaturas(g) {
  const total = g.faturas.reduce((t, f) => t + f.valor, 0);
  $('#faturas-sub').textContent = `${nomeMes(g.mes)} · ${reais(total)} em faturas que vencem no mês`;
  const selo = { paga: '<small class="selo ok">paga</small>', 'a pagar': '<small class="selo atencao">a pagar</small>', prevista: '<small class="selo">prevista</small>' };
  $('#faturas-lista').innerHTML = g.faturas
    .map(
      (f) => `<li><div class="info"><strong>${esc(f.cartao)}</strong>
        <small>${f.vence ? `vence ${dataBR(f.vence)} · ` : ''}${f.qtd ? `${f.qtd} compra${f.qtd > 1 ? 's' : ''} lançada${f.qtd > 1 ? 's' : ''} (${reais(f.compras)})` : 'sem compras lançadas'}</small>
        ${selo[f.situacao] || ''}
        ${f.por_categoria.length ? `<small class="g-fat-cats">${f.por_categoria.slice(0, 4).map((c) => `${esc(c.categoria)} ${reais(c.total)}`).join(' · ')}</small>` : ''}</div>
        <span class="valor">${reais(f.valor)}</span></li>`
    )
    .join('');
  $('#dlg-faturas').showModal();
}

function delta(no, atual, anterior, { menorEhMelhor }) {
  if (!anterior) {
    no.textContent = '';
    return;
  }
  const pct = Math.round(((atual - anterior) / anterior) * 100);
  const bom = menorEhMelhor ? pct <= 0 : pct >= 0;
  no.className = `delta ${pct === 0 ? '' : bom ? 'bom' : 'ruim'}`;
  no.textContent = pct === 0 ? '= mês anterior' : `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs ${nomeMes(somarMes(estado.mes, -1)).split(' ')[0].toLowerCase()}`;
}

function desenharPainel(r, g) {
  const t = g.totais;
  mostrarAlertaBoletos(g.boletos);
  const saldo = $('#k-saldo');
  G.contar(saldo, t.saldo);
  saldo.classList.toggle('negativo', t.saldo < 0);
  G.contar($('#k-receitas'), t.receitas);
  G.contar($('#k-despesas'), t.despesas);
  delta($('#k-receitas-delta'), t.receitas, g.anterior.receitas, { menorEhMelhor: false });
  delta($('#k-despesas-delta'), t.despesas, g.anterior.despesas, { menorEhMelhor: true });

  // gastos de cada dia
  const diasCorridos = g.ultimo_dia || g.dias.length;
  const gastoDias = g.dias.slice(0, diasCorridos).reduce((a, b) => a + b, 0);
  $('#g-dias-sub').textContent = gastoDias ? `${reais(gastoDias)} no mês · média ${reais(Math.round(gastoDias / diasCorridos))}/dia` : '';
  G.diasLista($('#g-dias'), g.dias, { ultimoDia: g.ultimo_dia, mes: g.mes, lancs: lancamentosMes });

  // categorias
  $('#g-modo-dica').textContent =
    g.modo === 'pagamento'
      ? `Quanto sai da conta no mês: cartões entram como fatura, no vencimento${g.a_pagar ? ` · ${reais(g.a_pagar)} ainda a pagar` : ''}.`
      : 'Quanto foi gasto no mês: cada compra entra na data em que foi feita.';
  if (g.categorias.length)
    G.rosca($('#g-rosca'), $('#g-rosca-leg'), g.categorias, ['Cartões', ...estado.config.categorias, 'Cartão (não detalhado)'], {
      controles: $('#g-rosca-ctl'),
      aoAbrirCartoes: () => abrirFaturas(g),
    });
  else {
    $('#g-rosca').innerHTML = '<p class="g-vazio">Sem gastos neste mês.</p>';
    $('#g-rosca-leg').innerHTML = '';
  }

  // ritmo (acumulado)
  const ant = g.anterior.variaveis_ate_dia;
  const atual = g.ultimo_dia ? g.acumulado.atual[g.ultimo_dia - 1] : g.acumulado.atual[g.acumulado.atual.length - 1];
  const sub = $('#g-ritmo-sub');
  if (g.ultimo_dia && ant) {
    const dif = atual - ant;
    sub.className = dif > 0 ? 'ruim' : 'bom';
    sub.textContent = `${reais(Math.abs(dif))} ${dif > 0 ? 'a mais' : 'a menos'} que no mesmo dia do mês passado`;
  } else {
    sub.className = '';
    sub.textContent = '';
  }
  G.linhaAcumulada($('#g-ritmo'), $('#g-ritmo-leg'), {
    atual: g.acumulado.atual,
    anterior: g.acumulado.anterior,
    ultimoDia: g.ultimo_dia,
    mes: g.mes,
    mesAnt: g.anterior.mes,
  });

  G.colunasMeses($('#g-meses'), $('#g-meses-leg'), g.historico);
  G.faturas($('#g-cartoes'), g.cartoes);

  // quais cartões mais usados: no modo pagamento, pelas faturas que vencem no mês; no modo compra, pelas compras do mês
  const porCartao = {};
  if (g.modo === 'pagamento') for (const f of g.faturas) porCartao[f.cartao] = (porCartao[f.cartao] || 0) + f.valor;
  else for (const c of g.cartoes) if (c.compras) porCartao[c.nome] = (porCartao[c.nome] || 0) + c.compras;
  const itensCartao = Object.entries(porCartao).map(([categoria, total]) => ({ categoria, total }));
  $('#g-cart-sub').textContent = g.modo === 'pagamento' ? 'faturas que vencem no mês' : 'compras feitas no mês';
  if (itensCartao.length) {
    G.rosca($('#g-cart-rosca'), $('#g-cart-leg'), itensCartao, estado.config.cartoes.map((c) => c.nome));
  } else {
    $('#g-cart-rosca').innerHTML = '<p class="g-vazio">Nenhum uso de cartão neste mês.</p>';
    $('#g-cart-leg').innerHTML = '';
  }
  G.barrasH($('#g-lojas'), g.estabelecimentos, {
    rotulo: (x) => x.estabelecimento,
    sub: (x) => `${x.qtd}× · ${x.categoria}`,
    cls: 's2',
    vazio: 'Ainda sem estabelecimentos este mês.',
  });
  $('#g-pessoas-tit').textContent = g.pessoas.map((p) => p.quem).join(' × ') || 'Quem gastou';
  G.pessoas($('#g-pessoas'), g.pessoas, (p) => {
    const cheio = r.por_pessoa.find((x) => x.quem === p.quem);
    if (cheio) abrirPessoa(cheio);
  });

  // contas fixas
  $('#k-fixas').textContent = reais(t.fixas);
  const pct = t.fixas ? Math.round((t.fixas_pagas / t.fixas) * 100) : 0;
  $('#k-fixas-barra').style.width = pct + '%';
  $('#k-fixas-txt').textContent = t.fixas
    ? `${reais(t.fixas_pagas)} pagos de ${reais(t.fixas)} (${pct}%)`
    : 'Cadastre os valores das contas fixas na aba Contas.';
  const ns = $('#k-nao-somados');
  ns.hidden = !t.nao_detalhado;
  ns.textContent = `Inclui ${reais(t.nao_detalhado)} de cartão não detalhado: parte das faturas que não foi lançada compra a compra.`;

  $('#exportar-pessoas').innerHTML = estado.config.pessoas
    .map((p) => `<button class="btn" type="button" data-relatorio="${esc(p)}">👤 Relatório ${esc(p)}</button>`)
    .join('');
}

function abrirPessoa(p) {
  const dlg = $('#dlg-pessoa');
  $('#pessoa-titulo').textContent = p.quem || 'Sem nome';
  $('#pessoa-sub').textContent = `${nomeMes(estado.mes)} · gastou ${reais(p.gastou)} · recebeu ${reais(p.recebeu)}`;
  const maior = Math.max(1, ...p.categorias.map((c) => c.total));
  $('#pessoa-categorias').innerHTML = p.categorias.length
    ? p.categorias
        .map(
          (c) => `<li><div class="topo-barra"><span>${esc(c.categoria)} <small class="selo">${c.qtd}</small></span>
          <b>${reais(c.total)}</b></div><div class="trilho"><div style="width:${(c.total / maior) * 100}%"></div></div></li>`
        )
        .join('')
    : '';
  const btn = $('#pessoa-baixar');
  btn.hidden = !p.quem;
  btn.onclick = () => baixar(estado.mes, p.quem);
  dlg.showModal();
}

// ---------- contas fixas ----------
let fixas = [];

async function carregarFixas() {
  fixas = await api(`/api/fixas?mes=${estado.mes}`);
  $('#fixas').innerHTML = fixas
    .map(
      (f) => `<li class="${f.paga ? 'paga' : ''}" data-id="${f.id}">
      <input type="checkbox" class="check" ${f.paga ? 'checked' : ''} aria-label="Paga">
      <div class="info clicavel"><strong>${esc(f.nome)}</strong>
        <small>${f.dia_vencimento ? `Vence dia ${f.dia_vencimento}` : 'Sem vencimento'} · ${esc(f.categoria)}</small></div>
      <span class="valor">${f.valor ? reais(f.valor) : '<small>definir</small>'}${
        f.paga && f.valor !== f.valor_cadastrado ? `<br><small>previsto ${reais(f.valor_cadastrado)}</small>` : ''
      }</span></li>`
    )
    .join('');
}

$('#fixas').addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-id]');
  if (!li) return;
  const conta = fixas.find((f) => f.id === Number(li.dataset.id));
  if (e.target.matches('.check')) {
    try {
      await api(`/api/fixas/${conta.id}/pago`, { metodo: 'POST', corpo: { mes: estado.mes, pago: e.target.checked } });
      li.classList.toggle('paga', e.target.checked);
      carregarResumo();
    } catch (err) {
      e.target.checked = !e.target.checked;
      aviso(err.message);
    }
    return;
  }
  editarFixa(conta);
});

$('#btn-nova-fixa').addEventListener('click', () => editarFixa(null));

function editarFixa(conta) {
  const dlg = $('#dlg-fixa');
  const form = $('#form-fixa');
  $('#fixa-titulo').textContent = conta ? 'Editar conta fixa' : 'Nova conta fixa';
  form.nome.value = conta?.nome || '';
  opcoes(form.categoria, estado.config.categorias, conta?.categoria || 'Contas da casa');
  const base = conta ? (conta.valor_cadastrado ?? conta.valor) : 0;
  form.valor.value = base ? paraCampo(base) : '';
  form.dia_vencimento.value = conta?.dia_vencimento || '';
  $('#fixa-excluir').hidden = !conta;
  dlg.onclose = async () => {
    const corpo = {
      nome: form.nome.value,
      categoria: form.categoria.value,
      valor: form.valor.value,
      dia_vencimento: form.dia_vencimento.value || null,
    };
    try {
      if (dlg.returnValue === 'salvar') {
        await api(conta ? `/api/fixas/${conta.id}` : '/api/fixas', { metodo: conta ? 'PUT' : 'POST', corpo });
        aviso('Salvo ✔');
      } else if (dlg.returnValue === 'excluir') {
        if (!confirm(`Remover "${conta.nome}" das contas fixas?`)) return;
        await api(`/api/fixas/${conta.id}`, { metodo: 'DELETE' });
        aviso('Removida');
      } else return;
      carregarFixas();
      carregarResumo();
    } catch (err) {
      aviso(err.message);
    }
  };
  dlg.returnValue = '';
  dlg.showModal();
}

// ---------- contas: variáveis, cartões, fixas ----------
$('#sub-contas').addEventListener('change', (e) => {
  const v = e.target.value;
  for (const p of ['variaveis', 'cartoes', 'fixas', 'boletos']) $(`#painel-${p}`).hidden = p !== v;
  if (v === 'boletos') carregarBoletos().catch((err) => aviso(err.message));
});

// ---------- boletos ----------
let boletos = [];
const hojeIso = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const diasAte = (iso) => Math.round((Date.parse(`${iso}T12:00:00Z`) - Date.parse(`${hojeIso()}T12:00:00Z`)) / 864e5);
function seloVenc(b) {
  if (!b.vencimento) return '<small class="selo">sem vencimento</small>';
  const d = diasAte(b.vencimento);
  if (d < 0) return `<small class="selo alerta">venceu há ${-d} dia${d === -1 ? '' : 's'}</small>`;
  if (d === 0) return '<small class="selo alerta">vence hoje</small>';
  if (d <= 3) return `<small class="selo atencao">vence em ${d} dia${d === 1 ? '' : 's'}</small>`;
  return `<small class="selo">vence ${dataBR(b.vencimento)}</small>`;
}

function mostrarAlertaBoletos(a) {
  const el = $('#bol-alerta');
  const n = a?.qtd || 0;
  $('#bol-contador').hidden = !n;
  $('#bol-contador').textContent = n;
  el.hidden = !n;
  if (!n) return;
  const venc = a.vencidos ? ` · <b>${a.vencidos} vencido${a.vencidos > 1 ? 's' : ''}</b>` : a.proximo ? ` · próximo vence ${dataBR(a.proximo)}` : '';
  el.classList.toggle('urgente', Boolean(a.vencidos) || (a.proximo && diasAte(a.proximo) <= 3));
  el.innerHTML = `🧾 <span>${n} boleto${n > 1 ? 's' : ''} em aberto · <b>${reais(a.total)}</b>${venc}</span><i>›</i>`;
}

$('#bol-alerta').addEventListener('click', () => {
  $('[data-aba=fixas]').click();
  const r = $('#sub-contas input[value=boletos]');
  r.checked = true;
  r.dispatchEvent(new Event('change', { bubbles: true }));
});

async function carregarBoletos() {
  const status = $('#bol-filtro input:checked').value;
  const r = await api(`/api/boletos?status=${status}`);
  boletos = r.itens;
  mostrarAlertaBoletos(r.abertos);
  $('#bol-resumo').textContent =
    status === 'aberto'
      ? r.abertos.qtd
        ? `${r.abertos.qtd} em aberto · ${reais(r.abertos.total)}`
        : 'Nenhum boleto em aberto 🎉'
      : '';
  $('#boletos').innerHTML = boletos
    .map((b) => {
      const tit = esc(b.descricao || (b.tipo === 'fatura' ? `Fatura ${b.cartao || ''}` : 'Boleto'));
      const det = [b.tipo === 'fatura' ? `💳 ${b.cartao || 'cartão'}` : b.categoria, b.quem].filter(Boolean).map(esc).join(' · ');
      return status === 'aberto'
        ? `<li data-id="${b.id}"><div class="info clicavel"><strong>${tit}</strong><small>${det}</small> ${seloVenc(b)}</div>
            <div class="acao-dir"><span class="valor">${reais(b.valor)}</span><button type="button" class="btn-mini" data-pagar>Pagar</button></div></li>`
        : `<li data-id="${b.id}" class="paga"><div class="info"><strong>${tit}</strong><small>${det} · pago ${dataBR(b.pago_em)}</small></div>
            <div class="acao-dir"><span class="valor">${reais(b.valor)}</span><button type="button" class="btn-mini" data-reabrir>Desfazer</button></div></li>`;
    })
    .join('');
}

$('#bol-filtro').addEventListener('change', () => carregarBoletos().catch((e) => aviso(e.message)));

$('#boletos').addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-id]');
  if (!li) return;
  const b = boletos.find((x) => x.id === Number(li.dataset.id));
  if (e.target.closest('[data-pagar]')) return pagarBoletoDlg(b);
  if (e.target.closest('[data-reabrir]')) {
    if (!confirm('Desfazer o pagamento? O lançamento gerado será apagado e o boleto volta para "em aberto".')) return;
    try {
      await api(`/api/boletos/${b.id}/reabrir`, { metodo: 'POST' });
      aviso('Voltou para em aberto');
      await carregarBoletos();
      recarregar();
    } catch (err) {
      aviso(err.message);
    }
    return;
  }
  if (e.target.closest('.info.clicavel')) editarBoleto(b);
});

function pagarBoletoDlg(b) {
  const dlg = $('#dlg-pagar');
  const f = $('#form-pagar');
  $('#pagar-titulo').textContent = `Pagar ${b.descricao || 'boleto'}`;
  $('#pagar-sub').textContent =
    `${reais(b.valor)}. ` + (b.tipo === 'fatura' ? 'Entra como fatura paga do cartão (só soma o que não foi lançado compra a compra).' : 'Vai somar nas despesas na data do pagamento.');
  f.data.value = hojeIso();
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'pagar') return;
    try {
      await api(`/api/boletos/${b.id}/pagar`, { metodo: 'POST', corpo: { data: f.data.value, quem: estado.quem } });
      aviso('Pago ✔');
      await carregarBoletos();
      recarregar();
    } catch (err) {
      aviso(err.message);
    }
  };
  dlg.returnValue = '';
  dlg.showModal();
}

$('#btn-novo-boleto').addEventListener('click', () => editarBoleto(null));

function editarBoleto(b) {
  const dlg = $('#dlg-boleto');
  const f = $('#form-boleto');
  const c = estado.config;
  $('#boleto-titulo').textContent = b ? 'Editar boleto' : 'Novo boleto';
  f.descricao.value = b?.descricao || '';
  f.valor.value = b ? paraCampo(b.valor) : '';
  f.vencimento.value = b?.vencimento || '';
  f.tipo.value = b?.tipo || 'conta';
  f.cartao_id.innerHTML = c.cartoes.map((x) => `<option value="${x.id}"${x.id === b?.cartao_id ? ' selected' : ''}>${esc(x.nome)}</option>`).join('');
  opcoes(f.categoria, c.categorias, b?.categoria || 'Outros');
  opcoes(f.quem, c.pessoas, b?.quem || estado.quem);
  // ao escolher o cartão da fatura, puxa o dia de vencimento cadastrado nele
  const puxarVencimento = (forcar) => {
    if (f.tipo.value !== 'fatura' || (f.vencimento.value && !forcar)) return;
    const cartao = c.cartoes.find((x) => x.id === Number(f.cartao_id.value));
    if (!cartao?.dia_vencimento) return;
    const [a, m, d] = hojeIso().split('-').map(Number);
    const montar = (ano, mes) => {
      const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
      return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(cartao.dia_vencimento, ultimo)).padStart(2, '0')}`;
    };
    let v = montar(a, m);
    if (Number(v.slice(8)) < d) v = m === 12 ? montar(a + 1, 1) : montar(a, m + 1);
    f.vencimento.value = v;
  };
  const trocar = () => {
    $('.bol-cartao', f).hidden = f.tipo.value !== 'fatura';
    $('.bol-categoria', f).hidden = f.tipo.value === 'fatura';
    puxarVencimento(false);
  };
  f.tipo.onchange = trocar;
  f.cartao_id.onchange = () => puxarVencimento(true);
  trocar();
  $('#boleto-excluir').hidden = !b;
  dlg.onclose = async () => {
    const corpo = {
      descricao: f.descricao.value,
      valor: f.valor.value,
      vencimento: f.vencimento.value || null,
      tipo: f.tipo.value,
      cartao_id: f.tipo.value === 'fatura' ? Number(f.cartao_id.value) : null,
      categoria: f.categoria.value,
      quem: f.quem.value,
    };
    try {
      if (dlg.returnValue === 'salvar') {
        await api(b ? `/api/boletos/${b.id}` : '/api/boletos', { metodo: b ? 'PUT' : 'POST', corpo });
        aviso('Salvo ✔');
      } else if (dlg.returnValue === 'excluir') {
        if (!confirm('Ignorar este boleto? Ele sai da lista e não soma em nada.')) return;
        await api(`/api/boletos/${b.id}`, { metodo: 'DELETE' });
        aviso('Ignorado');
      } else return;
      await carregarBoletos();
      carregarResumo();
    } catch (err) {
      aviso(err.message);
    }
  };
  dlg.returnValue = '';
  dlg.showModal();
}

function renderVariaveis(r) {
  const lista = r.variaveis.filter((v) => v.qtd > 0).sort((a, b) => b.total - a.total);
  const vazias = r.variaveis.filter((v) => v.qtd === 0);
  $('#variaveis').innerHTML =
    lista
      .map(
        (v, i) => `<li class="clicavel" data-var="${esc(v.categoria)}"><div class="info"><strong>${esc(v.categoria)}</strong>
        <small class="formas">${v.por_estabelecimento.slice(0, 3).map((f) => `${esc(f.estabelecimento)} ${reais(f.total)}`).join(' · ')}</small></div>
        <span class="valor">${reais(v.total)}</span></li>`
      )
      .join('') +
    (vazias.length
      ? `<li class="dia">Sem gastos este mês: ${vazias.map((v) => esc(v.categoria)).join(', ')}</li>`
      : '');
}

$('#variaveis').addEventListener('click', (e) => {
  const li = e.target.closest('[data-var]');
  if (!li) return;
  const v = resumoAtual.variaveis.find((x) => x.categoria === li.dataset.var);
  const dlg = $('#dlg-variavel');
  $('#variavel-titulo').textContent = v.categoria;
  $('#variavel-sub').textContent = `${nomeMes(estado.mes)} · ${reais(v.total)} em ${v.qtd} lançamento(s)`;
  const barras = (lista, nome) => {
    const maior = Math.max(1, ...lista.map((f) => f.total));
    return lista
      .map(
        (f) => `<li><div class="topo-barra"><span>${esc(f[nome])}</span><b>${reais(f.total)}</b></div>
      <div class="trilho"><div style="width:${(f.total / maior) * 100}%"></div></div></li>`
      )
      .join('');
  };
  $('#variavel-lojas').innerHTML = barras(v.por_estabelecimento, 'estabelecimento');
  $('#variavel-formas').innerHTML = barras(v.por_forma, 'forma');
  $('#variavel-itens').innerHTML = lancamentosMes
    .filter((l) => l.tipo === 'gasto' && l.categoria === v.categoria)
    .map(
      (l) => `<li><div class="info"><strong>${esc(l.descricao || l.categoria)}</strong>
      <small>${esc([dataBR(l.data), l.quem, l.cartao || l.pagamento].filter(Boolean).join(' · '))}</small></div>
      <span class="valor gasto">${reais(l.valor)}</span></li>`
    )
    .join('');
  dlg.showModal();
});

let cartoes = [];

function renderCartoes() {
  carregarListaCartoes().catch((err) => aviso(err.message));
}

/** Lista limpa: uma linha por cartão com a fatura que vence no mês e o valor que está valendo. */
async function carregarListaCartoes() {
  const lista = await api(`/api/cartoes/faturas?mes=${estado.mes}`);
  cartoes = lista;
  const dm = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
  const peso = (c) => c.fatura?.valor || c.proxima?.sistema || 0;
  $('#cartoes').innerHTML = [...lista]
    .sort((a, b) => peso(b) - peso(a) || a.nome.localeCompare(b.nome))
    .map((c) => {
      const f = c.fatura;
      let linha;
      let valor;
      let alerta = '';
      if (f) {
        valor = reais(f.valor);
        linha = `${f.vence ? `vence ${dm(f.vence)}` : 'sem vencimento'} · ${f.usar === 'banco' ? 'valor do banco' : `sistema · ${f.qtd} compra${f.qtd === 1 ? '' : 's'}`}`;
        if (f.banco && f.diferenca !== 0) {
          alerta = f.usar === 'banco'
            ? `<small class="cart-alerta">sistema ${reais(f.sistema)}</small>`
            : `<small class="cart-alerta">banco ${reais(f.banco.valor)}</small>`;
        } else if (f.banco) alerta = '<small class="cart-ok">✓ bate com o banco</small>';
      } else {
        valor = '<small>—</small>';
        linha = c.proxima?.sistema ? `próxima: ${reais(c.proxima.sistema)} até agora` : 'sem fatura neste mês';
      }
      if (!c.tem_datas) linha += ' · <span class="cart-aviso">cadastre o vencimento</span>';
      return `<li class="clicavel cart-linha" data-id="${c.id}">
        <div class="info"><strong>${esc(c.nome)}</strong><small>${linha}</small></div>
        <div class="acao-dir"><span class="valor">${valor}</span>${alerta}</div></li>`;
    })
    .join('');
}

$('#cartoes').addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-id]');
  if (!li) return;
  abrirConferencia(Number(li.dataset.id)).catch((err) => aviso(err.message));
});

// ---------- conferência de faturas (sistema × banco) ----------
let conf = null;
let confIdx = 0;

async function abrirConferencia(id, manterIdx) {
  const r = await api(`/api/cartoes/${id}/faturas?mes=${estado.mes}`);
  const antes = conf && conf.cartao.id === id && manterIdx ? confIdx : null;
  conf = r;
  // abre na fatura que vence no mês que está na tela (ou na atual)
  const doMes = r.faturas.findIndex((x) => (x.vence ? x.vence.startsWith(estado.mes) : false));
  confIdx = antes ?? (doMes >= 0 ? doMes : r.atual);
  $('#conf-titulo').textContent = r.cartao.nome;
  renderConferencia();
  if (!$('#dlg-conf').open) $('#dlg-conf').showModal();
}

function renderConferencia() {
  const f = conf.faturas[confIdx];
  $('#conf-ant').disabled = confIdx <= 0;
  $('#conf-prox').disabled = confIdx >= conf.faturas.length - 1;
  $('#conf-nova').hidden = true;
  if (!f) {
    $('#conf-fatura').textContent = 'Sem faturas ainda';
    $('#conf-datas').textContent = '';
    return;
  }
  const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const ate = new Date(Date.parse(`${f.fim}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
  $('#conf-fatura').textContent = `Fatura de ${nomeMes(f.mes).toLowerCase()}`;
  $('#conf-datas').textContent = [
    `compras de ${dm(f.inicio)} a ${dm(ate)}`,
    f.aberta ? `fecha ${dm(f.fecha)}` : 'fechada',
    f.vence ? `vence ${dm(f.vence)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  $('#conf-sistema').textContent = reais(f.sistema);
  $('#conf-sistema-sub').textContent = `${f.qtd} compra${f.qtd === 1 ? '' : 's'} lançada${f.qtd === 1 ? '' : 's'}`;
  if (f.banco) {
    $('#conf-banco').textContent = reais(f.banco.valor);
    $('#conf-banco-sub').textContent = `${f.banco.fonte}${f.banco.pago ? ' · paga' : ''}`;
  } else {
    $('#conf-banco').textContent = '—';
    $('#conf-banco-sub').textContent = f.aberta ? 'fatura ainda aberta' : 'não chegou · vale o do sistema';
  }
  const dif = $('#conf-dif');
  if (!f.banco) {
    dif.className = 'conf-dif';
    dif.textContent = f.aberta
      ? 'Enquanto a fatura não fecha, vale o que o sistema somou.'
      : 'Sem o valor do banco, o sistema considera só as compras lançadas.';
  } else if (f.diferenca === 0) {
    dif.className = 'conf-dif ok';
    dif.textContent = '✓ Bate certinho com o banco.';
  } else if (f.diferenca > 0) {
    dif.className = 'conf-dif ruim';
    dif.textContent =
      f.usar === 'banco'
        ? `Usando o valor do banco: os ${reais(f.diferenca)} que não foram lançados entram nos totais como "cartão não detalhado".`
        : `Faltam ${reais(f.diferenca)} no sistema: alguma compra não foi lançada. Lance a compra que faltou ou escolha "Banco" para usar o valor da fatura.`;
  } else {
    dif.className = 'conf-dif atencao';
    dif.textContent = `O sistema tem ${reais(-f.diferenca)} a mais que o banco: confira se alguma compra está repetida, no cartão errado ou caiu na fatura seguinte.`;
  }
  $('#conf-informar').textContent = f.banco ? 'Corrigir valor do banco' : 'Informar valor do banco';
  // qual valor entra nos totais
  const usar = f.usar || 'sistema';
  $(`#conf-usar input[value=${usar}]`).checked = true;
  $('#conf-usar input[value=banco]').disabled = !f.banco;
  $('#conf-usar').classList.toggle('sem-banco', !f.banco);
  $$('.conf-box').forEach((b) => b.classList.toggle('usado', b.dataset.usar === usar));
  $('#conf-compras').innerHTML = f.compras.length
    ? f.compras
        .map(
          (l) => `<li class="clicavel" data-l="${l.id}"><div class="info"><strong>${esc(l.descricao || l.categoria)}</strong>
          <small>${esc([dataBR(l.data), l.categoria, l.quem].filter(Boolean).join(' · '))}</small></div>
          <span class="valor">${reais(l.valor)}</span></li>`
        )
        .join('')
    : '<li class="g-vazio">Nenhuma compra lançada neste período.</li>';
}

$('#conf-ant').addEventListener('click', () => {
  confIdx = Math.max(0, confIdx - 1);
  renderConferencia();
});
$('#conf-prox').addEventListener('click', () => {
  confIdx = Math.min(conf.faturas.length - 1, confIdx + 1);
  renderConferencia();
});
$('#conf-editar').addEventListener('click', () => {
  $('#dlg-conf').close();
  editarCartao(cartoes.find((x) => x.id === conf.cartao.id) || conf.cartao);
});

async function salvarValorBanco(valor) {
  const f = conf.faturas[confIdx];
  await api(`/api/cartoes/${conf.cartao.id}/faturas/${f.mes}`, { metodo: 'PUT', corpo: { valor, quem: estado.quem } });
  aviso('Fatura do banco salva ✔');
  await abrirConferencia(conf.cartao.id, true);
  recarregar();
}

$('#conf-informar').addEventListener('click', async () => {
  const f = conf.faturas[confIdx];
  const atual = f.banco ? paraCampo(f.banco.valor) : '';
  const v = prompt(`Quanto veio a fatura de ${nomeMes(f.mes).toLowerCase()} no app do banco? (deixe vazio para apagar)`, atual);
  if (v === null) return;
  try {
    await salvarValorBanco(v.trim() || '0');
  } catch (err) {
    aviso(err.message);
  }
});
$('#conf-usar').addEventListener('change', async (e) => {
  const f = conf.faturas[confIdx];
  try {
    await api(`/api/cartoes/${conf.cartao.id}/faturas/${f.mes}/usar`, { metodo: 'PUT', corpo: { usar: e.target.value, quem: estado.quem } });
    aviso(e.target.value === 'banco' ? 'Usando o valor do banco ✔' : 'Usando o valor do sistema ✔');
    await abrirConferencia(conf.cartao.id, true);
    recarregar();
  } catch (err) {
    aviso(err.message);
    renderConferencia();
  }
});

$('#conf-add').addEventListener('click', () => {
  const f = conf.faturas[confIdx];
  const box = $('#conf-nova');
  const form = $('#form-conf');
  box.hidden = false;
  form.descricao.value = '';
  form.valor.value = f.banco && f.diferenca > 0 ? paraCampo(f.diferenca) : '';
  const ate = new Date(Date.parse(`${f.fim}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
  form.data.min = f.inicio;
  form.data.max = ate;
  form.data.value = hojeIso() < ate ? (hojeIso() >= f.inicio ? hojeIso() : f.inicio) : ate;
  opcoes(form.categoria, estado.config.categorias, 'Outros');
  form.descricao.focus();
});
$('#conf-nova-cancelar').addEventListener('click', () => ($('#conf-nova').hidden = true));
$('#conf-nova-salvar').addEventListener('click', async () => {
  const form = $('#form-conf');
  try {
    await api('/api/lancamentos', {
      metodo: 'POST',
      corpo: {
        tipo: 'gasto',
        descricao: form.descricao.value,
        valor: form.valor.value,
        data: form.data.value,
        categoria: form.categoria.value,
        pagamento: 'Crédito',
        cartao_id: conf.cartao.id,
        quem: estado.quem,
        origem: 'manual',
      },
    });
    aviso('Compra lançada ✔');
    await abrirConferencia(conf.cartao.id, true);
    recarregar();
  } catch (err) {
    aviso(err.message);
  }
});

$('#conf-compras').addEventListener('click', (e) => {
  const li = e.target.closest('[data-l]');
  if (!li) return;
  const l = conf.faturas[confIdx].compras.find((x) => x.id === Number(li.dataset.l));
  editarLanc(l, () => abrirConferencia(conf.cartao.id, true).catch(() => {}));
});

$('#btn-novo-cartao').addEventListener('click', () => editarCartao(null));

function editarCartao(c) {
  const dlg = $('#dlg-cartao');
  const form = $('#form-cartao');
  $('#cartao-titulo').textContent = c ? 'Editar cartão' : 'Novo cartão';
  form.nome.value = c?.nome || '';
  form.fatura_ref.value = c?.fatura_ref || 'anterior';
  form.dia_vencimento.value = c?.dia_vencimento || '';
  form.dia_fechamento.value = c?.dia_fechamento || '';
  const atualizarDica = () => {
    const v = Number(form.dia_vencimento.value);
    const f = Number(form.dia_fechamento.value);
    $('#cartao-ref').hidden = Boolean(v || f);
    form.dia_fechamento.placeholder = v ? `auto: ${v - 7 >= 1 ? v - 7 : v + 23}` : 'auto';
  };
  form.dia_vencimento.oninput = atualizarDica;
  form.dia_fechamento.oninput = atualizarDica;
  atualizarDica();
  $('#cartao-excluir').hidden = !c;
  dlg.onclose = async () => {
    const corpo = {
      nome: form.nome.value,
      fatura_ref: form.fatura_ref.value,
      dia_vencimento: form.dia_vencimento.value || null,
      dia_fechamento: form.dia_fechamento.value || null,
    };
    try {
      if (dlg.returnValue === 'salvar') {
        await api(c ? `/api/cartoes/${c.id}` : '/api/cartoes', { metodo: c ? 'PUT' : 'POST', corpo });
        aviso('Salvo ✔');
      } else if (dlg.returnValue === 'excluir') {
        if (!confirm(`Remover o cartão ${c.nome}? Os lançamentos antigos continuam.`)) return;
        await api(`/api/cartoes/${c.id}`, { metodo: 'DELETE' });
        aviso('Removido');
      } else return;
      await recarregarConfig();
      recarregar();
    } catch (err) {
      aviso(err.message);
    }
  };
  dlg.returnValue = '';
  dlg.showModal();
}

// ---------- categorias ----------
let categoriasLista = [];

async function abrirCategorias() {
  categoriasLista = await api('/api/categorias');
  renderCategorias();
  $('#dlg-categorias').onclose = async () => {
    await recarregarConfig();
    recarregar();
  };
  $('#dlg-categorias').showModal();
}

const tipoCat = () => $('#cat-tipo input:checked').value;

function renderCategorias() {
  $('#lista-categorias').innerHTML = categoriasLista
    .filter((c) => c.tipo === tipoCat())
    .map(
      (c) => `<li data-cat="${c.id}"><div class="info"><strong>${esc(c.nome)}</strong></div>
      ${
        c.nome === 'Outros'
          ? '<small class="selo">padrão</small>'
          : `<span class="cat-acoes"><button type="button" data-acao="renomear">Renomear</button>
             <button type="button" data-acao="remover">Remover</button></span>`
      }</li>`
    )
    .join('');
}

$('#btn-categorias').addEventListener('click', () => abrirCategorias().catch((e) => aviso(e.message)));
$('#cat-tipo').addEventListener('change', renderCategorias);

$('#btn-add-categoria').addEventListener('click', async () => {
  const nome = $('#nova-categoria').value.trim();
  if (!nome) return;
  try {
    await api('/api/categorias', { metodo: 'POST', corpo: { nome, tipo: tipoCat() } });
    $('#nova-categoria').value = '';
    categoriasLista = await api('/api/categorias');
    renderCategorias();
    aviso(`Categoria ${nome} criada ✔`);
  } catch (err) {
    aviso(err.message);
  }
});

$('#lista-categorias').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-acao]');
  if (!b) return;
  const c = categoriasLista.find((x) => x.id === Number(b.closest('[data-cat]').dataset.cat));
  try {
    if (b.dataset.acao === 'renomear') {
      const nome = prompt(`Novo nome para "${c.nome}":`, c.nome);
      if (!nome || nome.trim() === c.nome) return;
      await api(`/api/categorias/${c.id}`, { metodo: 'PUT', corpo: { nome } });
      aviso('Renomeada ✔');
    } else {
      if (!confirm(`Remover "${c.nome}" da lista? Os lançamentos antigos continuam nos relatórios.`)) return;
      await api(`/api/categorias/${c.id}`, { metodo: 'DELETE' });
      aviso('Removida');
    }
    categoriasLista = await api('/api/categorias');
    renderCategorias();
  } catch (err) {
    aviso(err.message);
  }
});

// ---------- configurações ----------
function abrirConfig() {
  const dlg = $('#dlg-config');
  opcoes($('#cfg-quem'), estado.config.pessoas, estado.quem, estado.quem ? undefined : 'Escolha…');
  const ia = estado.config.ia;
  $('#cfg-ia').textContent = ia.texto_e_foto
    ? `Leitura por IA ligada (${ia.motor}): foto, áudio e texto.`
    : 'Leitura por IA desligada. Dá para lançar à mão normalmente.';
  atualizarTelegram();
  dlg.onclose = () => {
    if (dlg.returnValue === 'sair') return sair();
    const quem = $('#cfg-quem').value;
    if (quem) {
      estado.quem = quem;
      guardar.gravar('quem', quem);
      montarFormManual();
    }
  };
  dlg.returnValue = '';
  dlg.showModal();
}
$('#btn-config').addEventListener('click', abrirConfig);

async function atualizarTelegram() {
  const st = $('#tg-status');
  const btn = $('#tg-conectar');
  const abrir = $('#tg-abrir');
  btn.hidden = true;
  abrir.hidden = true;
  try {
    const t = await api('/api/telegram');
    if (!t.configurado) {
      st.textContent = 'Ainda não configurado: falta o segredo TELEGRAM_TOKEN no Cloudflare.';
      return;
    }
    if (t.bot) {
      abrir.href = `https://t.me/${t.bot}`;
      abrir.hidden = false;
    }
    const quem = t.pessoas?.length ? ` Entraram: ${t.pessoas.join(', ')}.` : ' Ninguém entrou ainda: mande /entrar e o PIN para o robô.';
    if (t.conectado) {
      st.textContent = `Conectado como @${t.bot}.${quem}${t.erro_recente ? ` Último erro: ${t.erro_recente}` : ''}`;
      btn.textContent = 'Reconectar';
    } else {
      st.textContent = `Robô @${t.bot || '?'} encontrado. Toque em Conectar para ligar ao app.`;
      btn.textContent = 'Conectar';
    }
    btn.hidden = false;
  } catch (err) {
    st.textContent = err.message;
  }
}

$('#tg-conectar').addEventListener('click', async () => {
  const btn = $('#tg-conectar');
  btn.disabled = true;
  try {
    const r = await api('/api/telegram/conectar', { metodo: 'POST' });
    aviso(`Robô @${r.bot} conectado ✔`);
    await atualizarTelegram();
  } catch (err) {
    aviso(err.message);
  } finally {
    btn.disabled = false;
  }
});

async function baixar(mes, pessoa) {
  aviso('Gerando a planilha…');
  try {
    const qs = new URLSearchParams();
    if (mes) qs.set('mes', mes);
    if (pessoa) qs.set('pessoa', pessoa);
    const blob = await api(`/api/exportar.xlsx${qs.toString() ? `?${qs}` : ''}`);
    const nome = pessoa ? `relatorio-${pessoa.toLowerCase()}-${mes}.xlsx` : `financas-${mes || 'completo'}.xlsx`;
    const arquivo = new File([blob], nome, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    // No celular, abre o menu para salvar ou mandar (WhatsApp, e-mail, Drive)
    if (navigator.canShare?.({ files: [arquivo] })) {
      try {
        await navigator.share({ files: [arquivo], title: nome });
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(arquivo);
    a.download = nome;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (err) {
    aviso(err.message);
  }
}
$('#cfg-exportar').addEventListener('click', (e) => { e.preventDefault(); baixar(estado.mes); });
$('#cfg-exportar-tudo').addEventListener('click', (e) => { e.preventDefault(); baixar(''); });
$('#aba-resumo').addEventListener('click', (e) => {
  const b = e.target.closest('[data-exportar]');
  if (b) baixar(b.dataset.exportar === 'mes' ? estado.mes : '');
  const r = e.target.closest('[data-relatorio]');
  if (r) baixar(estado.mes, r.dataset.relatorio);
});

// ---------- navegação ----------
$('#abas').addEventListener('click', (e) => {
  const b = e.target.closest('[data-aba]');
  if (!b) return;
  estado.aba = b.dataset.aba;
  $$('#abas button').forEach((x) => x.classList.toggle('ativo', x === b));
  $$('.aba').forEach((s) => (s.hidden = s.id !== `aba-${estado.aba}`));
  window.scrollTo(0, 0);
});

$('#mes-nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-mes]');
  if (!b) return;
  estado.mes = somarMes(estado.mes, Number(b.dataset.mes));
  atualizarMes();
});

function atualizarMes() {
  $('#mes-titulo').textContent = nomeMes(estado.mes);
  recarregar();
}

async function recarregarConfig() {
  try {
    const cfg = await api('/api/config');
    estado.config = cfg;
    montarFormManual();
  } catch {
    /* mantém a anterior */
  }
}

async function recarregar() {
  try {
    await carregarLancamentos();
    await Promise.all([carregarResumo(), carregarFixas()]);
  } catch (err) {
    aviso(err.message);
  }
}

// ---------- início ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
if (estado.pin) iniciar();
else sair();
