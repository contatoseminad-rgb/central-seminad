// Contabilidade simples da Tesouraria: lançamentos de entradas e saídas, importação de extrato (CSV ou OFX)
// e resumo por mês e por categoria.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';

export const CATEGORIAS = ['Mensalidades', 'Inscrições', 'Livros', 'Eventos', 'Doações', 'Outras entradas', 'Professores', 'Aluguel e contas', 'Material', 'Marketing', 'Impostos e taxas', 'Tecnologia', 'Outras saídas'];

const dados = arquivoJson('contabil', {
  lancamentos: [],
  regras: [
    { contem: 'mensalidade', categoria: 'Mensalidades' },
    { contem: 'inscri', categoria: 'Inscrições' },
    { contem: 'livro', categoria: 'Livros' },
    { contem: 'melhor envio', categoria: 'Livros' },
    { contem: 'infinitepay', categoria: 'Livros' },
    { contem: 'tarifa', categoria: 'Impostos e taxas' },
    { contem: 'iof', categoria: 'Impostos e taxas' },
    { contem: 'energia', categoria: 'Aluguel e contas' },
    { contem: 'aluguel', categoria: 'Aluguel e contas' },
    { contem: 'internet', categoria: 'Aluguel e contas' },
  ],
});

function categorizar(descricao, valor) {
  const d = String(descricao).toLowerCase();
  const r = dados.get().regras.find((x) => d.includes(x.contem.toLowerCase()));
  if (r) return r.categoria;
  return valor >= 0 ? 'Outras entradas' : 'Outras saídas';
}

const numero = (v) => {
  let s = String(v).trim().replace(/[R$\s]/g, '');
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  return Number(s);
};

export function lancar({ data, descricao, valor, categoria, conta = '', origem = 'manual', ref = null }) {
  const v = numero(valor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !isFinite(v) || !descricao) throw new Error('Informe data (aaaa-mm-dd), descrição e valor.');
  const l = { id: novoId(), data, descricao: String(descricao).slice(0, 200), valor: Math.round(v * 100) / 100, categoria: CATEGORIAS.includes(categoria) ? categoria : categorizar(descricao, v), conta: String(conta).slice(0, 60), origem, ref, criado: new Date().toISOString() };
  dados.get().lancamentos.push(l);
  dados.salvar();
  return l;
}

export function editarLancamento(id, campos = {}) {
  const l = dados.get().lancamentos.find((x) => x.id === id);
  if (!l) throw new Error('Lançamento não encontrado.');
  if (campos.categoria && CATEGORIAS.includes(campos.categoria)) l.categoria = campos.categoria;
  if (campos.descricao) l.descricao = String(campos.descricao).slice(0, 200);
  if (campos.apagar) dados.get().lancamentos = dados.get().lancamentos.filter((x) => x.id !== id);
  dados.salvar();
  return true;
}

export function listarLancamentos({ mes = '', categoria = '' } = {}) {
  return dados
    .get()
    .lancamentos.filter((l) => !mes || l.data.startsWith(mes))
    .filter((l) => !categoria || l.categoria === categoria)
    .sort((a, b) => (a.data < b.data ? 1 : -1));
}

export function resumoMes(mes) {
  const ls = listarLancamentos({ mes });
  const porCategoria = {};
  let entradas = 0;
  let saidas = 0;
  for (const l of ls) {
    porCategoria[l.categoria] = Math.round(((porCategoria[l.categoria] || 0) + l.valor) * 100) / 100;
    if (l.valor >= 0) entradas += l.valor;
    else saidas += l.valor;
  }
  return { mes, entradas: Math.round(entradas * 100) / 100, saidas: Math.round(saidas * 100) / 100, saldo: Math.round((entradas + saidas) * 100) / 100, porCategoria, quantidade: ls.length };
}

// Extrato: aceita OFX (padrão dos bancos) ou CSV com colunas data; descrição; valor
export function importarExtrato(texto, conta = '') {
  const t = String(texto);
  const existentes = new Set(dados.get().lancamentos.map((l) => `${l.data}|${l.valor}|${l.descricao}`));
  const novos = [];
  if (/<STMTTRN>/i.test(t)) {
    for (const bloco of t.split(/<STMTTRN>/i).slice(1)) {
      const campo = (n) => (bloco.match(new RegExp(`<${n}>([^<\\r\\n]+)`, 'i')) || [])[1]?.trim();
      const d = campo('DTPOSTED') || '';
      const data = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      novos.push({ data, valor: campo('TRNAMT'), descricao: campo('MEMO') || campo('NAME') || 'Lançamento do extrato' });
    }
  } else {
    const linhas = t.replace(/\r/g, '').split('\n').filter((l) => l.trim());
    const sep = (linhas[0].match(/;/g) || []).length >= 2 ? ';' : ',';
    for (const linha of linhas) {
      const c = linha.split(sep).map((s) => s.trim().replace(/^"|"$/g, ''));
      const m = (c[0] || '').match(/(\d{2})\/(\d{2})\/(\d{4})/) || (c[0] || '').match(/(\d{4})-(\d{2})-(\d{2})/);
      if (!m) continue; // pula títulos
      const data = m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${m[2]}-${m[1]}`;
      const valor = c[c.length - 1] && isFinite(numero(c[c.length - 1])) ? c[c.length - 1] : c[2];
      novos.push({ data, valor, descricao: c.slice(1, c.length - 1).join(' ').trim() || 'Lançamento do extrato' });
    }
  }
  let importados = 0;
  let repetidos = 0;
  for (const n of novos) {
    const v = Math.round(numero(n.valor) * 100) / 100;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(n.data) || !isFinite(v)) continue;
    const chave = `${n.data}|${v}|${String(n.descricao).slice(0, 200)}`;
    if (existentes.has(chave)) {
      repetidos++;
      continue;
    }
    existentes.add(chave);
    lancar({ data: n.data, descricao: n.descricao, valor: v, conta, origem: 'extrato' });
    importados++;
  }
  registrar('tesouraria', 'Extrato importado', `${importados} lançamentos, ${repetidos} repetidos ignorados${conta ? ' · ' + conta : ''}`);
  return { importados, repetidos };
}
