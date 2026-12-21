// Ouvir áudios (OpenAI) e ler comprovantes de pagamento (Claude), para a Central responder com base neles.
import Anthropic from '@anthropic-ai/sdk';
import { valorConexao } from './conexoes.js';

const MODELO_LEITURA = process.env.MODELO_LEITURA || 'claude-haiku-5-5';
const MODELOS_TRANSCRICAO = ['gpt-4o-mini-transcribe', 'whisper-1'];

let testes = null; // para simulações
export function _usarMidiaDeTeste(t) {
  testes = t;
}

// Ouvir áudios: tenta primeiro os serviços GRATUITOS e só depois o pago.
// 1) Groq (Whisper, plano gratuito)  2) Google Gemini (plano gratuito do AI Studio)  3) OpenAI (pago)
// Se nenhum conseguir, devolve vazio e o atendente pede com gentileza que a pessoa escreva.
const ext = (m) => (/mpeg|mp3/.test(m) ? 'mp3' : /mp4|m4a|aac/.test(m) ? 'm4a' : /wav/.test(m) ? 'wav' : /webm/.test(m) ? 'webm' : 'ogg');

async function viaWhisper(url, chave, modelos, buffer, mimetype, nomeServico) {
  let erro;
  for (const modelo of modelos) {
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mimetype.split(';')[0] || 'audio/ogg' }), `audio.${ext(mimetype)}`);
    form.append('model', modelo);
    form.append('language', 'pt');
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${chave}` }, body: form });
    if (r.ok) return ((await r.json()).text || '').trim();
    erro = new Error(`${nomeServico} respondeu ${r.status}${r.status === 401 ? ' (chave inválida)' : r.status === 429 ? ' (limite gratuito do momento)' : ''}`);
    if (r.status === 401 || r.status === 429) break;
  }
  throw erro;
}

async function viaGemini(chave, buffer, mimetype) {
  let erro;
  for (const modelo of ['gemini-3.5-flash', 'gemini-2.5-flash']) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave },
      body: JSON.stringify({
        contents: [{ parts: [{ inline_data: { mime_type: mimetype.split(';')[0] || 'audio/ogg', data: buffer.toString('base64') } }, { text: 'Transcreva exatamente o que é falado neste áudio, em português do Brasil. Responda só com a transcrição, sem comentários.' }] }],
      }),
    });
    if (r.ok) {
      const j = await r.json();
      return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    }
    erro = new Error(`Gemini respondeu ${r.status}${r.status === 400 || r.status === 403 ? ' (confira a chave)' : r.status === 429 ? ' (limite gratuito do momento)' : ''}`);
    if (r.status !== 404) break;
  }
  throw erro;
}

export const ultimaTranscricao = { servico: null, erros: [] };

export async function transcreverAudio(buffer, mimetype = 'audio/ogg') {
  if (testes?.transcrever) return testes.transcrever(buffer);
  const tentativas = [];
  const groq = valorConexao('groq', 'chave');
  const gemini = valorConexao('gemini', 'chave');
  const openai = valorConexao('openai', 'chave');
  if (groq) tentativas.push(['Groq (grátis)', () => viaWhisper('https://api.groq.com/openai/v1/audio/transcriptions', groq, ['whisper-large-v3-turbo', 'whisper-large-v3'], buffer, mimetype, 'Groq')]);
  if (gemini) tentativas.push(['Gemini (grátis)', () => viaGemini(gemini, buffer, mimetype)]);
  if (openai) tentativas.push(['OpenAI', () => viaWhisper('https://api.openai.com/v1/audio/transcriptions', openai, MODELOS_TRANSCRICAO, buffer, mimetype, 'OpenAI')]);
  if (!tentativas.length) throw new Error('Nenhum serviço para ouvir áudios. Conecte o Groq ou o Gemini (gratuitos) em Conexões.');
  const erros = [];
  for (const [nome, fazer] of tentativas) {
    try {
      const texto = await fazer();
      if (texto) {
        ultimaTranscricao.servico = nome;
        ultimaTranscricao.erros = erros;
        return texto;
      }
    } catch (e) {
      erros.push(`${nome}: ${e.message}`);
    }
  }
  ultimaTranscricao.erros = erros;
  const e = new Error('Não consegui ouvir o áudio. ' + erros.join(' · '));
  throw e;
}

const PEDIDO = `Analise o arquivo. Se for um comprovante de pagamento (PIX, transferência, boleto pago ou recibo), responda só com JSON:
{"comprovante": true, "valor": "R$ 0,00", "data": "dd/mm/aaaa", "pagador": "nome ou vazio", "recebedor": "nome ou vazio", "banco": "banco ou vazio"}
Se não for comprovante, responda só com: {"comprovante": false, "descricao": "o que a imagem mostra, em até 12 palavras"}`;

export async function lerComprovante(buffer, mimetype = 'image/jpeg') {
  if (testes?.lerComprovante) return testes.lerComprovante(buffer);
  const chave = valorConexao('claude', 'chave');
  if (!chave) throw new Error('Falta a chave do Claude em Conexões.');
  const dados = buffer.toString('base64');
  const tipo = mimetype.split(';')[0];
  const arquivo = /pdf/.test(tipo)
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: dados } }
    : { type: 'image', source: { type: 'base64', media_type: ['image/png', 'image/webp', 'image/gif'].includes(tipo) ? tipo : 'image/jpeg', data: dados } };
  const r = await new Anthropic({ apiKey: chave }).messages.create({
    model: MODELO_LEITURA,
    max_tokens: 300,
    messages: [{ role: 'user', content: [arquivo, { type: 'text', text: PEDIDO }] }],
  });
  const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const json = texto.match(/\{[\s\S]*\}/);
  return json ? JSON.parse(json[0]) : { comprovante: false, descricao: 'arquivo' };
}
