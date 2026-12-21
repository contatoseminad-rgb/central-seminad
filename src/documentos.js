// Biblioteca de documentos (PDF e imagens): programação, escala de aulas, calendário, regulamento.
// Cada documento tem uma categoria. Ao subir um novo com "substituir", o antigo da mesma categoria é apagado.
import fs from 'node:fs';
import path from 'node:path';
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';

const PASTA = () => path.join(process.env.PASTA_DADOS, 'documentos');
const dados = arquivoJson('documentos', { lista: [] });
const TIPOS = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export const CATEGORIAS = [
  { id: 'programacao', nome: 'Programação das aulas' },
  { id: 'escala', nome: 'Escala de aulas' },
  { id: 'calendario', nome: 'Calendário acadêmico' },
  { id: 'regulamento', nome: 'Regulamento e manuais' },
  { id: 'comunicado', nome: 'Imagens de comunicados' },
  { id: 'outro', nome: 'Outros' },
];

export function listarDocumentos(categoria = '') {
  return dados.get().lista.filter((d) => !categoria || d.categoria === categoria);
}

export function salvarDocumento({ buffer, mimetype, titulo, categoria = 'outro', descricao = '', substituir = true }) {
  if (!buffer?.length) throw new Error('Arquivo vazio.');
  if (buffer.length > 30 * 1024 * 1024) throw new Error('O arquivo passa de 30 MB.');
  const tipo = String(mimetype || '').split(';')[0].trim().toLowerCase();
  const ext = TIPOS[tipo];
  if (!ext) throw new Error('Formato não aceito. Use PDF, JPG, PNG ou WEBP.');
  if (!titulo?.trim()) throw new Error('Dê um título ao documento.');
  if (!CATEGORIAS.some((c) => c.id === categoria)) categoria = 'outro';
  const d = dados.get();
  if (substituir && !['outro', 'comunicado'].includes(categoria)) {
    for (const velho of d.lista.filter((x) => x.categoria === categoria)) apagarArquivo(velho);
    d.lista = d.lista.filter((x) => x.categoria !== categoria);
  }
  const id = novoId();
  fs.mkdirSync(PASTA(), { recursive: true });
  fs.writeFileSync(path.join(PASTA(), `${id}.${ext}`), buffer);
  const doc = { id, titulo: titulo.trim().slice(0, 140), categoria, descricao: String(descricao).slice(0, 400), arquivo: `${id}.${ext}`, mimetype: tipo, tamanho: buffer.length, criado: new Date().toISOString(), envios: 0 };
  d.lista.push(doc);
  dados.salvar();
  registrar('academico', 'Documento adicionado', `${doc.titulo} (${categoria})`);
  return doc;
}

function apagarArquivo(doc) {
  try {
    fs.unlinkSync(path.join(PASTA(), doc.arquivo));
  } catch {}
}

export function apagarDocumento(id) {
  const d = dados.get();
  const doc = d.lista.find((x) => x.id === id);
  if (!doc) throw new Error('Documento não encontrado.');
  apagarArquivo(doc);
  d.lista = d.lista.filter((x) => x.id !== id);
  dados.salvar();
  registrar('academico', 'Documento apagado', doc.titulo);
  return true;
}

// Aceita id, título ou categoria (pega o mais recente da categoria)
export function lerDocumento(chave) {
  const k = String(chave || '').toLowerCase();
  const l = dados.get().lista;
  const doc = l.find((x) => x.id === chave) || l.find((x) => x.titulo.toLowerCase() === k) || [...l].reverse().find((x) => x.categoria === k) || l.find((x) => x.titulo.toLowerCase().includes(k));
  if (!doc) throw new Error('Documento não encontrado.');
  return { ...doc, buffer: fs.readFileSync(path.join(PASTA(), doc.arquivo)) };
}

export function contarEnvioDocumento(id) {
  const doc = dados.get().lista.find((x) => x.id === id);
  if (doc) {
    doc.envios = (doc.envios || 0) + 1;
    dados.salvar();
  }
}

export function resumoDocumentos() {
  return dados
    .get()
    .lista.map((d) => `${d.id}: "${d.titulo}" (${CATEGORIAS.find((c) => c.id === d.categoria)?.nome || d.categoria})${d.descricao ? ' ' + d.descricao : ''}`)
    .join('\n');
}
