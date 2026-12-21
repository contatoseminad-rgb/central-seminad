// Biblioteca de áudios prontos (por exemplo, gravados na Manus): respostas em voz para dúvidas frequentes.
// O atendente envia o áudio certo quando a pergunta for sobre aquele assunto.
import fs from 'node:fs';
import path from 'node:path';
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';

const PASTA = () => path.join(process.env.PASTA_DADOS, 'audios');
const dados = arquivoJson('audios', { lista: [] });
const TIPOS = { 'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm' };

export function listarAudios() {
  return dados.get().lista;
}

export function salvarAudio({ buffer, mimetype, titulo, assuntos = '' }) {
  if (!buffer?.length) throw new Error('Arquivo de áudio vazio.');
  if (buffer.length > 16 * 1024 * 1024) throw new Error('O áudio passa de 16 MB, o limite do WhatsApp.');
  const tipo = String(mimetype || '').split(';')[0].trim().toLowerCase();
  const ext = TIPOS[tipo];
  if (!ext) throw new Error('Formato não aceito. Use MP3, OGG, M4A, AAC, WAV ou WEBM.');
  if (!titulo?.trim()) throw new Error('Dê um título ao áudio.');
  const id = novoId();
  fs.mkdirSync(PASTA(), { recursive: true });
  fs.writeFileSync(path.join(PASTA(), `${id}.${ext}`), buffer);
  const a = { id, titulo: titulo.trim().slice(0, 120), assuntos: String(assuntos).trim().slice(0, 400), arquivo: `${id}.${ext}`, mimetype: tipo, tamanho: buffer.length, criado: new Date().toISOString(), envios: 0 };
  dados.get().lista.push(a);
  dados.salvar();
  registrar('secretaria', 'Áudio adicionado à biblioteca', a.titulo);
  return a;
}

export function editarAudio(id, { titulo, assuntos, apagar } = {}) {
  const d = dados.get();
  const a = d.lista.find((x) => x.id === id);
  if (!a) throw new Error('Áudio não encontrado.');
  if (apagar) {
    try {
      fs.unlinkSync(path.join(PASTA(), a.arquivo));
    } catch {}
    d.lista = d.lista.filter((x) => x.id !== id);
  } else {
    if (titulo) a.titulo = String(titulo).slice(0, 120);
    if (assuntos !== undefined) a.assuntos = String(assuntos).slice(0, 400);
  }
  dados.salvar();
  return true;
}

export function lerAudio(id) {
  const a = dados.get().lista.find((x) => x.id === id || x.titulo.toLowerCase() === String(id).toLowerCase());
  if (!a) throw new Error('Áudio não encontrado na biblioteca.');
  return { ...a, buffer: fs.readFileSync(path.join(PASTA(), a.arquivo)) };
}

export function contarEnvio(id) {
  const a = dados.get().lista.find((x) => x.id === id);
  if (a) {
    a.envios = (a.envios || 0) + 1;
    dados.salvar();
  }
}

// Texto curto para o atendente saber quais áudios existem
export function resumoAudios() {
  return dados
    .get()
    .lista.map((a) => `${a.id}: "${a.titulo}"${a.assuntos ? ` (assuntos: ${a.assuntos})` : ''}`)
    .join('\n');
}
