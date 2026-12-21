// Loja de livros: catálogo, frete e etiqueta pelo Melhor Envio, link de pagamento pela InfinitePay e pedidos.
// InfinitePay serve só para livros da loja e o frete deles (ou quando o Diretor liberar). Mensalidades NUNCA passam por aqui.
// Envio sempre como pessoa física (CPF do remetente), sem nota fiscal: declaração de conteúdo.
import { arquivoJson, novoId } from './dados.js';
import { valorConexao } from './conexoes.js';
import { registrar } from './registro.js';
import { lancar } from './contabil.js';
import { enderecoTunel } from './tunel.js';
import { garantirFicha, anotar } from './crm.js';
import { modoDe } from './funcoes.js';
import { encaminharAoDiretor } from './filas.js';

const dados = arquivoJson('loja', {
  livros: [],
  pedidos: [],
  remetente: { nome: '', cpf: '', telefone: '', email: '', cep: '', rua: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' },
  equipeEnvio: 'envio', // nome, função ou assunto de quem imprime e posta (ex.: Junior)
});
const ME = 'https://melhorenvio.com.br/api/v2/me';
const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const so = (t) => String(t || '').replace(/\D/g, '');
const num = (v) => {
  let s = String(v).replace(/[R$\s]/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  return Number(s);
};

// Avisos para fora (WhatsApp), ligados pelo servidor para evitar dependência circular
let avisar = { cliente: null, diretor: null, equipe: null };
export function ligarAvisosDaLoja(f) {
  avisar = { ...avisar, ...f };
}

// ---------- Configuração ----------
export function configLoja() {
  const d = dados.get();
  return { remetente: d.remetente, equipeEnvio: d.equipeEnvio };
}
export function salvarConfigLoja({ remetente, equipeEnvio } = {}) {
  const d = dados.get();
  if (remetente) for (const k of Object.keys(d.remetente)) if (remetente[k] !== undefined) d.remetente[k] = String(remetente[k]).trim().slice(0, 120);
  if (equipeEnvio !== undefined) d.equipeEnvio = String(equipeEnvio).trim().slice(0, 60);
  dados.salvar();
  return configLoja();
}

// ---------- Catálogo ----------
export function listarLivros({ ativos = false } = {}) {
  return dados.get().livros.filter((l) => !ativos || l.ativo !== false);
}

export function salvarLivro(c = {}) {
  const d = dados.get();
  let l = c.id && d.livros.find((x) => x.id === c.id);
  if (c.apagar && l) {
    d.livros = d.livros.filter((x) => x.id !== l.id);
    dados.salvar();
    return null;
  }
  if (!l) {
    if (!c.titulo || !(num(c.preco) > 0)) throw new Error('Informe título e preço do livro.');
    l = { id: novoId(), criado: new Date().toISOString(), ativo: true };
    d.livros.push(l);
  }
  for (const k of ['titulo', 'autor', 'descricao']) if (c[k] !== undefined) l[k] = String(c[k]).slice(0, k === 'descricao' ? 600 : 160);
  if (c.preco !== undefined) l.preco = Math.round(num(c.preco) * 100) / 100;
  for (const k of ['estoque', 'peso', 'largura', 'altura', 'comprimento']) if (c[k] !== undefined && c[k] !== '' && isFinite(num(c[k]))) l[k] = num(c[k]);
  if (c.ativo !== undefined) l.ativo = !!c.ativo;
  l.peso ||= 0.6;
  l.largura ||= 16;
  l.altura ||= 4;
  l.comprimento ||= 23;
  dados.salvar();
  return l;
}

const livro = (id) => {
  const q = String(id).toLowerCase().trim();
  const ls = dados.get().livros;
  return ls.find((l) => l.id === id) || ls.find((l) => l.titulo?.toLowerCase() === q) || ls.find((l) => l.titulo?.toLowerCase().includes(q));
};

function linhasDe(itens) {
  if (!Array.isArray(itens) || !itens.length) throw new Error('Escolha ao menos um livro.');
  return itens.map((i) => {
    const l = livro(i.livroId);
    if (!l) throw new Error(`Livro não encontrado no catálogo: ${i.livroId}`);
    const q = Math.max(1, Number(i.quantidade) || 1);
    return { livroId: l.id, titulo: l.titulo, quantidade: q, preco: l.preco, peso: l.peso, largura: l.largura, altura: l.altura, comprimento: l.comprimento };
  });
}

// Um pacote só (Correios aceita um volume por etiqueta)
function pacote(linhas) {
  return {
    height: Math.max(2, Math.ceil(linhas.reduce((s, x) => s + (x.altura || 4) * x.quantidade, 0))),
    width: Math.max(11, ...linhas.map((x) => x.largura || 16)),
    length: Math.max(16, ...linhas.map((x) => x.comprimento || 23)),
    weight: Math.max(0.1, Math.round(linhas.reduce((s, x) => s + (x.peso || 0.6) * x.quantidade, 0) * 100) / 100),
  };
}

// ---------- Melhor Envio ----------
async function me(caminho, corpo, metodo = 'POST') {
  const token = valorConexao('melhorenvio', 'token');
  if (!token) throw new Error('Conecte o Melhor Envio em Conexões.');
  const contatoTecnico = dados.get().remetente.email;
  const r = await fetch(ME + caminho, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': `Central SEMINAD${contatoTecnico ? ` (${contatoTecnico})` : ''}` },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const det = j?.message || (j?.errors && Object.values(j.errors).flat().join(' ')) || '';
    if (r.status === 401) throw new Error('O token do Melhor Envio não vale mais. Gere outro e cole em Conexões.');
    if (r.status === 403) throw new Error('O token do Melhor Envio não tem permissão para isso. Gere um token novo marcando todas as permissões (carrinho, compra, gerar e imprimir etiquetas, rastreio).');
    throw new Error(`Melhor Envio: ${det || 'erro ' + r.status}`.slice(0, 300));
  }
  return j;
}

export async function cotarFrete({ cepDestino, itens }) {
  const cepOrigem = so(dados.get().remetente.cep || valorConexao('melhorenvio', 'cep'));
  if (cepOrigem.length !== 8) throw new Error('Falta o CEP de origem (Conexões › Melhor Envio, ou Loja › Remetente).');
  const cep = so(cepDestino);
  if (cep.length !== 8) return { internacional: true, aviso: 'CEP fora do Brasil ou inválido. Se a pessoa mora fora do Brasil, diga que a Central vai pesquisar o frete internacional e retornar, e encaminhe ao Diretor.' };
  const linhas = linhasDe(itens);
  const products = linhas.map((x) => ({ id: x.livroId, width: x.largura, height: x.altura, length: x.comprimento, weight: x.peso, insurance_value: x.preco, quantity: x.quantidade }));
  const lista = await me('/shipment/calculate', { from: { postal_code: cepOrigem }, to: { postal_code: cep }, products });
  return (Array.isArray(lista) ? lista : [])
    .filter((s) => !s.error && s.price)
    .map((s) => ({ servicoId: s.id, servico: `${s.company?.name || ''} ${s.name}`.trim(), preco: Number(s.custom_price || s.price), prazoDias: s.custom_delivery_time || s.delivery_time }))
    .sort((a, b) => a.preco - b.preco)
    .slice(0, 5);
}

function validarDestinatario(d = {}) {
  const x = { nome: String(d.nome || '').trim(), cpf: so(d.cpf), telefone: so(d.telefone), email: String(d.email || '').trim(), cep: so(d.cep), rua: String(d.rua || '').trim(), numero: String(d.numero || '').trim(), complemento: String(d.complemento || '').trim(), bairro: String(d.bairro || '').trim(), cidade: String(d.cidade || '').trim(), uf: String(d.uf || '').trim().toUpperCase().slice(0, 2) };
  const falta = [];
  if (x.nome.split(' ').length < 2) falta.push('nome completo');
  if (x.cpf.length !== 11) falta.push('CPF');
  if (x.cep.length !== 8) falta.push('CEP');
  if (!x.rua) falta.push('rua');
  if (!x.numero) falta.push('número');
  if (!x.bairro) falta.push('bairro');
  if (!x.cidade) falta.push('cidade');
  if (x.uf.length !== 2) falta.push('estado (UF)');
  return { destinatario: x, falta };
}

function remetenteME() {
  const r = dados.get().remetente;
  const falta = ['nome', 'cpf', 'telefone', 'cep', 'rua', 'numero', 'bairro', 'cidade', 'uf'].filter((k) => !String(r[k] || '').trim());
  if (falta.length) throw new Error(`Complete os dados do remetente em Loja › Remetente: ${falta.join(', ')}.`);
  return { name: r.nome, phone: so(r.telefone), email: r.email || undefined, document: so(r.cpf), address: r.rua, number: r.numero, complement: r.complemento, district: r.bairro, city: r.cidade, state_abbr: r.uf, country_id: 'BR', postal_code: so(r.cep) };
}

// Compra a etiqueta com o saldo da carteira do Melhor Envio, gera e pega o link para imprimir
export async function comprarEtiqueta(pedidoId) {
  const p = dados.get().pedidos.find((x) => x.id === pedidoId);
  if (!p) throw new Error('Pedido não encontrado.');
  if (p.etiqueta?.url) return p;
  if (!p.frete?.servicoId || !p.destinatario) throw new Error('O pedido não tem frete escolhido ou endereço completo.');
  const d = p.destinatario;
  const corpo = {
    service: p.frete.servicoId,
    from: remetenteME(),
    to: { name: d.nome, phone: d.telefone, email: d.email || undefined, document: d.cpf, address: d.rua, number: d.numero, complement: d.complemento, district: d.bairro, city: d.cidade, state_abbr: d.uf, country_id: 'BR', postal_code: d.cep },
    products: p.itens.map((x) => ({ name: x.titulo, quantity: x.quantidade, unitary_value: x.preco })),
    volumes: [pacote(p.itens)],
    options: { insurance_value: p.itens.reduce((s, x) => s + x.preco * x.quantidade, 0), receipt: false, own_hand: false, reverse: false, non_commercial: true, platform: 'Central SEMINAD', tags: [{ tag: p.id }] },
  };
  try {
    const carrinho = p.etiqueta?.id ? { id: p.etiqueta.id } : await me('/cart', corpo);
    const id = carrinho.id;
    p.etiqueta = { id, status: 'no carrinho' };
    dados.salvar();
    await me('/shipment/checkout', { orders: [id] });
    p.etiqueta.status = 'paga';
    await me('/shipment/generate', { orders: [id] });
    p.etiqueta.status = 'gerada';
    const imp = await me('/shipment/print', { mode: 'public', orders: [id] });
    p.etiqueta.url = imp.url;
    p.status = 'etiqueta';
    dados.salvar();
    registrar('loja', 'Etiqueta gerada no Melhor Envio', `${p.nome || ''} · ${p.frete.servico}`, p.nome || p.contato);
    await avisar.equipe?.(dados.get().equipeEnvio, `Imprimir a etiqueta e postar o pedido de ${p.nome} (${p.itens.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')}).\nEtiqueta: ${p.etiqueta.url}`);
    await buscarRastreio(p.id).catch(() => {});
    return p;
  } catch (e) {
    p.etiqueta = { ...(p.etiqueta || {}), erro: /saldo|balance|insufficient|insuficiente/i.test(e.message) ? 'Sem saldo na carteira do Melhor Envio. Adicione saldo e clique em "Gerar etiqueta" no pedido.' : e.message };
    dados.salvar();
    registrar('loja', 'Erro ao gerar etiqueta', p.etiqueta.erro, p.nome || p.contato);
    encaminharAoDiretor({ departamento: 'loja', contato: p.contato || `pedido-${p.id}`, nome: p.nome, resumo: `Etiqueta do pedido de ${p.nome} não foi gerada: ${p.etiqueta.erro}` });
    throw new Error(p.etiqueta.erro);
  }
}

export async function buscarRastreio(pedidoId) {
  const p = dados.get().pedidos.find((x) => x.id === pedidoId);
  if (!p?.etiqueta?.id || p.rastreio) return p;
  const r = await me('/shipment/tracking', { orders: [p.etiqueta.id] });
  const t = r?.[p.etiqueta.id] || Object.values(r || {})[0];
  const codigo = t?.tracking || null;
  if (codigo) {
    p.rastreio = codigo;
    p.rastreioLink = t.melhorenvio_tracking ? `https://www.melhorrastreio.com.br/rastreio/${t.melhorenvio_tracking}` : `https://rastreamento.correios.com.br/app/index.php?objetos=${codigo}`;
    dados.salvar();
  }
  return p;
}

// Chamado pelo agendador: pede o endereço a quem comprou na Loja InfinitePay (das 7h às 22h),
// busca rastreios novos e avisa o comprador (só dentro do expediente)
export async function rodadaDaLoja({ podeEnviar, horaBoa }) {
  for (const p of dados.get().pedidos.filter((x) => x.precisaAvisar)) {
    if (!horaBoa) break;
    try {
      await avisar.cliente?.(
        p.contato,
        `Olá, ${p.nome.split(' ')[0]}! Aqui é da secretaria do SEMINAD. Recebemos a sua compra de ${p.itens.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')}. Muito obrigado! 📚\n\nPara enviarmos, preciso calcular o frete. Pode me mandar, por favor: nome completo, CPF, CEP, rua, número, complemento, bairro, cidade e estado? Se morar fora do Brasil, me diga o país.`
      );
      p.precisaAvisar = false;
      dados.salvar();
    } catch (e) {
      console.error('[loja] aviso', e.message);
    }
  }
  for (const p of dados.get().pedidos.filter((x) => x.status === 'etiqueta' && !x.rastreioAvisado)) {
    try {
      await buscarRastreio(p.id);
      if (p.rastreio && p.contato && podeEnviar) {
        await avisar.cliente?.(p.contato, `Olá, ${(p.nome || '').split(' ')[0]}! Seu pedido do SEMINAD já está a caminho. 📦\nCódigo de rastreio: ${p.rastreio}\nAcompanhe aqui: ${p.rastreioLink}`);
        p.rastreioAvisado = true;
        p.status = 'enviado';
        dados.salvar();
        registrar('loja', 'Rastreio enviado ao comprador', p.rastreio, p.nome || p.contato);
      }
    } catch (e) {
      console.error('[loja] rastreio', e.message);
    }
  }
}

// ---------- Pedido e link InfinitePay ----------
// tipo "completo": livros + frete num link só (venda pelo WhatsApp)
// tipo "frete": os livros já foram pagos na Loja Online da InfinitePay; aqui cobra só o frete
export async function criarPedido({ contato = null, nome = '', itens, frete = null, destinatario = null, liberadoPeloDiretor = false, motivo = 'livros', pedidoExistente = null }) {
  if (motivo !== 'livros' && !liberadoPeloDiretor) throw new Error('A InfinitePay só pode ser usada para livros da loja e o frete deles. Mensalidades e inscrições são pelo sistema do SEMINAD.');
  const handle = String(valorConexao('infinitepay', 'handle') || '').replace(/^\$/, '').trim();
  if (!handle) throw new Error('Conecte a InfinitePay em Conexões (sua InfiniteTag).');
  let p = pedidoExistente ? dados.get().pedidos.find((x) => x.id === pedidoExistente) : null;
  if (pedidoExistente && !p) throw new Error('Pedido não encontrado.');
  let dest = null;
  if (destinatario) {
    const v = validarDestinatario(destinatario);
    if (v.falta.length) return { faltaInformar: v.falta, aviso: `Peça à pessoa: ${v.falta.join(', ')}. Sem isso não dá para gerar a etiqueta.` };
    dest = v.destinatario;
  }
  if (frete && !frete.servicoId) throw new Error('Escolha uma opção de frete da cotação (com o código do serviço).');
  const linhas = p ? p.itens : linhasDe(itens);
  if (!p)
    for (const x of linhas) {
      const l = livro(x.livroId);
      if (l?.estoque !== undefined && l.estoque < x.quantidade) throw new Error(`Sem estoque suficiente de "${l.titulo}".`);
    }
  const items = p?.tipo === 'frete' ? [] : linhas.map((x) => ({ quantity: x.quantidade, price: Math.round(x.preco * 100), description: x.titulo.slice(0, 100) }));
  if (frete?.preco) items.push({ quantity: 1, price: Math.round(Number(frete.preco) * 100), description: `Frete ${frete.servico || ''}`.trim().slice(0, 100) });
  if (!items.length) throw new Error('Nada a cobrar: escolha o frete.');
  if (!p) {
    p = { id: novoId(), tipo: 'completo', contato, nome, itens: linhas, criado: new Date().toISOString(), status: 'aguardando_pagamento' };
    dados.get().pedidos.push(p);
  }
  Object.assign(p, { frete, destinatario: dest || p.destinatario || null, valorCobrado: items.reduce((s, i) => s + i.price * i.quantity, 0) / 100, status: 'aguardando_pagamento' });
  p.total = p.tipo === 'frete' ? (p.valorLivros || 0) + (frete?.preco || 0) : p.valorCobrado;
  const corpo = { handle, order_nsu: `${p.id}-${Date.now().toString(36)}`, items };
  p.nsu = corpo.order_nsu;
  const base = enderecoTunel();
  if (base) corpo.webhook_url = `${base}/loja/infinitepay/${p.id}`;
  const r = await fetch('https://api.checkout.infinitepay.io/links', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.url) throw new Error(`A InfinitePay não gerou o link (${r.status}). Confira sua InfiniteTag em Conexões.`);
  p.link = j.url;
  dados.salvar();
  if (contato) {
    const f = garantirFicha(contato, nome);
    if (f) anotar(f.id, `Loja: link de ${brl(p.valorCobrado)} (${p.tipo === 'frete' ? 'frete' : linhas.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')})`);
  }
  registrar('loja', 'Link de pagamento criado', `${p.tipo === 'frete' ? 'Frete' : linhas.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')} · ${brl(p.valorCobrado)}`, nome || contato);
  return p;
}

// Venda feita na Loja Online da InfinitePay (ela não avisa sistemas de fora): o Diretor ou o Claude registra aqui
export async function registrarVendaDaLoja({ nome, telefone, itens, valorPago = 0 }) {
  if (!nome || so(telefone).length < 10) throw new Error('Informe nome e WhatsApp do comprador.');
  const linhas = linhasDe(itens);
  let tel = so(telefone);
  if (tel.length <= 11) tel = '55' + tel;
  const contato = `${tel}@s.whatsapp.net`;
  const p = { id: novoId(), tipo: 'frete', contato, nome, itens: linhas, valorLivros: num(valorPago) || linhas.reduce((s, x) => s + x.preco * x.quantidade, 0), status: 'pago_sem_frete', criado: new Date().toISOString() };
  dados.get().pedidos.push(p);
  for (const x of linhas) {
    const l = livro(x.livroId);
    if (l && l.estoque !== undefined) l.estoque = Math.max(0, l.estoque - x.quantidade);
  }
  dados.salvar();
  try {
    lancar({ data: p.criado.slice(0, 10), descricao: `Venda Loja InfinitePay · ${nome}`, valor: p.valorLivros, categoria: 'Livros', conta: 'InfinitePay', origem: 'loja', ref: p.id });
  } catch {}
  const f = garantirFicha(contato, nome);
  if (f) anotar(f.id, `Comprou na Loja InfinitePay: ${linhas.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')}. Falta o frete.`);
  registrar('loja', 'Venda da Loja InfinitePay registrada', `${nome}: ${linhas.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')}`, nome);
  p.precisaAvisar = true; // a rodada da loja manda a mensagem ao comprador (das 7h às 22h)
  dados.salvar();
  await avisar.diretor?.(`Nova venda na Loja InfinitePay: ${nome}, ${linhas.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')}. Vou pedir o endereço para calcular o frete.`);
  return p;
}

// Pedido em aberto desta pessoa (para o atendente continuar de onde parou)
export function pedidoEmAberto(contato) {
  return (
    dados
      .get()
      .pedidos.filter((p) => p.contato === contato && ['pago_sem_frete', 'aguardando_pagamento'].includes(p.status))
      .at(-1) || null
  );
}

export function listarPedidos(status = '') {
  return dados.get().pedidos.filter((p) => !status || p.status === status).slice(-300).reverse();
}

export function mudarPedido(id, { status, rastreio } = {}) {
  const p = dados.get().pedidos.find((x) => x.id === id);
  if (!p) throw new Error('Pedido não encontrado.');
  if (status && ['aguardando_pagamento', 'pago_sem_frete', 'pago', 'etiqueta', 'enviado', 'entregue', 'cancelado'].includes(status)) {
    if (status === 'pago' && !['pago', 'etiqueta', 'enviado', 'entregue'].includes(p.status)) baixarPedido(p, 'manual');
    else p.status = status;
  }
  if (rastreio !== undefined) p.rastreio = String(rastreio).slice(0, 60);
  dados.salvar();
  return p;
}

function baixarPedido(p, origem) {
  p.status = 'pago';
  p.pagoEm = new Date().toISOString();
  if (p.tipo !== 'frete')
    for (const i of p.itens) {
      const l = livro(i.livroId);
      if (l && l.estoque !== undefined) l.estoque = Math.max(0, l.estoque - i.quantidade);
    }
  try {
    lancar({ data: p.pagoEm.slice(0, 10), descricao: `${p.tipo === 'frete' ? 'Frete' : 'Venda de livros'} · pedido ${p.id}${p.nome ? ' · ' + p.nome : ''}`, valor: p.valorCobrado || p.total, categoria: 'Livros', conta: 'InfinitePay', origem, ref: p.id });
  } catch {}
  registrar('loja', 'Pedido pago', `${brl(p.valorCobrado || p.total)} (${origem})`, p.nome || p.contato);
  dados.salvar();
  depoisDoPagamento(p).catch((e) => console.error('[loja]', e.message));
}

async function depoisDoPagamento(p) {
  const resumo = `${p.nome || 'Comprador'}: ${p.itens.map((x) => `${x.quantidade}x ${x.titulo}`).join(', ')} · ${brl(p.total || p.valorCobrado)}`;
  if (p.contato) await avisar.cliente?.(p.contato, `Pagamento recebido, ${(p.nome || '').split(' ')[0]}! Muito obrigado. 🙏 Já estamos preparando o envio e logo mando o código de rastreio por aqui.`);
  if (!p.frete?.servicoId || !p.destinatario) {
    await avisar.diretor?.(`Venda paga na loja: ${resumo}. Sem frete pelo Melhor Envio: combine a entrega.`);
    return;
  }
  if (modoDe('loja.vendas') === 'automatico') {
    try {
      await comprarEtiqueta(p.id);
      await avisar.diretor?.(`Venda concluída: ${resumo}. Etiqueta gerada (${p.frete.servico}) e enviada para quem cuida do envio.`);
    } catch (e) {
      await avisar.diretor?.(`Venda paga: ${resumo}. A etiqueta NÃO foi gerada: ${e.message}`);
    }
  } else {
    encaminharAoDiretor({ departamento: 'loja', contato: p.contato || `pedido-${p.id}`, nome: p.nome, resumo: `Venda paga: gerar a etiqueta em Loja › Pedidos (${p.frete.servico}).` });
    await avisar.diretor?.(`Venda paga: ${resumo}. Gere a etiqueta em Loja › Pedidos.`);
  }
}

// Aviso da InfinitePay. O aviso não vem assinado, então sempre conferimos na própria InfinitePay antes de dar baixa.
export async function avisoInfinitePay(pedidoId, corpo = {}) {
  const p = dados.get().pedidos.find((x) => x.id === pedidoId);
  if (!p || ['pago', 'etiqueta', 'enviado', 'entregue'].includes(p.status)) return false;
  const handle = String(valorConexao('infinitepay', 'handle') || '').replace(/^\$/, '').trim();
  const r = await fetch('https://api.checkout.infinitepay.io/payment_check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle, order_nsu: p.nsu || p.id, transaction_nsu: corpo.transaction_nsu, slug: corpo.invoice_slug || corpo.slug }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.paid) return false;
  baixarPedido(p, 'InfinitePay');
  return true;
}
