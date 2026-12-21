// Voz da Central: transforma texto em áudio com voz neural natural (vozes femininas e masculinas em português)
// e devolve um OGG/Opus pronto para ir como mensagem de voz no WhatsApp.
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import ffmpegPath from 'ffmpeg-static';
import { spawn } from 'node:child_process';
import { valorConexao } from './conexoes.js';

// gemini: voz do Google (a mesma tecnologia dos áudios do Manus), usada quando a chave do Gemini está em Conexões.
// As outras são a reserva gratuita.
export const VOZES = {
  secretaria: { gemini: 'Kore', edge: 'pt-BR-FranciscaNeural', estilo: 'Fale como uma secretária brasileira extremamente profissional, calorosa e gentil, em ritmo natural de conversa, sem soar robótica', descricao: 'Feminina, profissional e calorosa (padrão)' },
  suave: { gemini: 'Aoede', edge: 'pt-BR-ThalitaMultilingualNeural', estilo: 'Fale de forma suave, acolhedora e sorridente, como quem conversa com alguém querido, em português do Brasil', descricao: 'Feminina, suave e acolhedora' },
  firme: { gemini: 'Leda', edge: 'pt-BR-FranciscaNeural', estilo: 'Fale com clareza, segurança e respeito, em tom profissional e objetivo, em português do Brasil', descricao: 'Feminina, firme e objetiva (cobranças e avisos)' },
  masculina: { gemini: 'Charon', edge: 'pt-BR-AntonioNeural', estilo: 'Fale de forma calma, segura e profissional, em português do Brasil', descricao: 'Masculina, calma e profissional' },
};
VOZES.thalita = VOZES.suave;
VOZES.francisca = VOZES.secretaria;
VOZES.antonio = VOZES.masculina;

async function viaGemini(texto, v) {
  const chave = valorConexao('gemini', 'chave');
  if (!chave) return null;
  let ultimo;
  for (const modelo of ['gemini-2.5-pro-preview-tts', 'gemini-2.5-flash-preview-tts', 'gemini-3-flash-tts', 'gemini-3-pro-tts']) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': chave },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${v.estilo}: ${texto}` }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: v.gemini } } } },
      }),
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    if (r.ok) {
      const j = await r.json();
      const dado = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
      if (dado?.data) return { pcm: Buffer.from(dado.data, 'base64'), taxa: Number(/rate=(\d+)/.exec(dado.mimeType || '')?.[1] || 24000) };
    }
    ultimo = `${modelo}: ${r.status}`;
    if (![404, 400].includes(r.status)) break;
  }
  console.error('[voz] Gemini não gerou áudio:', ultimo);
  return null;
}

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function sintetizar(texto, vozId, rate) {
  const tts = new MsEdgeTTS();
  await tts.setMetadata(vozId, OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS);
  const { audioStream } = tts.toStream(esc(texto), { rate });
  const partes = [];
  await new Promise((ok, erro) => {
    const t = setTimeout(() => erro(new Error('A voz demorou demais para responder.')), 60000);
    audioStream.on('data', (c) => partes.push(c));
    audioStream.on('end', () => (clearTimeout(t), ok()));
    audioStream.on('close', () => (clearTimeout(t), ok()));
    audioStream.on('error', (e) => (clearTimeout(t), erro(e)));
  });
  try {
    tts.close();
  } catch {}
  const buf = Buffer.concat(partes);
  if (buf.length < 500) throw new Error('A voz não gerou áudio.');
  return buf;
}

// Qualquer áudio (ou PCM cru) -> OGG/Opus (formato de mensagem de voz do WhatsApp)
function paraOgg(entrada, pcm = null) {
  return new Promise((ok, erro) => {
    const origem = pcm ? ['-f', 's16le', '-ar', String(pcm), '-ac', '1', '-i', 'pipe:0'] : ['-i', 'pipe:0'];
    const p = spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', ...origem, '-c:a', 'libopus', '-b:a', '32k', '-ac', '1', '-ar', '48000', '-f', 'ogg', 'pipe:1']);
    const out = [];
    let err = '';
    p.stdout.on('data', (c) => out.push(c));
    p.stderr.on('data', (c) => (err += c));
    p.on('error', erro);
    p.on('close', (code) => (code === 0 ? ok(Buffer.concat(out)) : erro(new Error(`Conversão do áudio falhou: ${err.slice(0, 200)}`))));
    p.stdin.on('error', () => {});
    p.stdin.end(entrada);
  });
}

export async function falar(texto, voz = 'secretaria', { velocidade = '-4%' } = {}) {
  if (!String(texto || '').trim()) throw new Error('Escreva o texto do áudio.');
  if (texto.length > 2500) throw new Error('Texto longo demais para um áudio (máximo 2500 caracteres).');
  const v = VOZES[voz] || VOZES.secretaria;
  const g = await viaGemini(texto, v).catch(() => null);
  if (g) return paraOgg(g.pcm, g.taxa);
  let webm;
  try {
    webm = await sintetizar(texto, v.edge, velocidade);
  } catch (e) {
    if (v.edge === VOZES.secretaria.edge) throw e;
    webm = await sintetizar(texto, VOZES.secretaria.edge, velocidade); // reserva
  }
  return paraOgg(webm);
}

// Para testes: converte qualquer áudio em OGG/Opus
export const converterParaOgg = paraOgg;
