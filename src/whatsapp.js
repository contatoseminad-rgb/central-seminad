// Conexão com o WhatsApp por QR Code (Baileys).
import { lerAudio, contarEnvio } from './audios.js';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import pino from 'pino';
import {
  makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
  generateMessageIDV2,
  downloadMediaMessage,
  makeCacheableSignalKeyStore,
  proto,
} from 'baileys';
import { registrarMensagem } from './store.js';
import { aoReceberMensagem, diagnosticarPendentes, equipeRespondeu, iniciarVarreduraPeriodica, varrerPendentes } from './atendente.js';
import { guardarLid, usarBuscaDoWhatsapp, ehLid } from './lids.js';
import { anotarQueda, anotarNaoAbriu, anotarRecuperada } from './sentinela.js';

const idsDoAtendente = new Set(); // mensagens enviadas pelo atendente automático (não contam como equipe)

// v5.0: guarda as últimas mensagens enviadas para o WhatsApp poder pedir de novo (reenvio quando não abre no celular da pessoa)
const enviadasRecentes = new Map();
function lembrarEnviada(enviada) {
  if (!enviada?.key?.id || !enviada.message) return;
  enviadasRecentes.set(enviada.key.id, enviada.message);
  if (enviadasRecentes.size > 1000) enviadasRecentes.delete(enviadasRecentes.keys().next().value);
}
// Mensagens que chegaram sem abrir: se o reenvio não vier, a Central anota para a sentinela
const naoAbertas = new Map(); // id -> jid
// Recebidas fora do tempo real (o WhatsApp entrega depois de uma queda): até quantas horas a Central ainda responde
const HORAS_RECUPERAR = Number(process.env.HORAS_RECUPERAR || 6);

const PASTA_SESSAO = path.join(process.env.PASTA_DADOS || path.resolve('data'), 'sessao-whatsapp');
const logger = pino({ level: process.env.LOG_WHATSAPP || 'silent' });

const estado = {
  situacao: 'desconectado', // desconectado | aguardando_qr | conectando | conectado
  qr: null,
  codigo: null, // código de 8 letras para conectar pelo número
  numero: null,
  nome: null,
  erro: null,
};
let sock = null;
let tentativas = 0;
let numeroPareamento = null;

export function statusWhatsapp() {
  return { ...estado };
}

export function temSessaoSalva() {
  return fs.existsSync(path.join(PASTA_SESSAO, 'creds.json'));
}

function extrairTexto(m) {
  const msg = m.message || {};
  const interno = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg;
  return (
    interno.conversation ||
    interno.extendedTextMessage?.text ||
    interno.imageMessage?.caption ||
    interno.videoMessage?.caption ||
    interno.documentMessage?.caption ||
    (interno.imageMessage && '[imagem]') ||
    (interno.audioMessage && '[áudio]') ||
    (interno.videoMessage && '[vídeo]') ||
    (interno.documentMessage && `[documento: ${interno.documentMessage.fileName || 'arquivo'}]`) ||
    (interno.stickerMessage && '[figurinha]') ||
    (interno.locationMessage && '[localização]') ||
    (interno.contactMessage && '[contato]') ||
    null
  );
}

// Áudios, imagens e PDFs: devolve o tipo e uma função para baixar o arquivo quando for preciso
function midiaDe(m) {
  const msg = m.message || {};
  const interno = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg;
  const conteudo = interno.audioMessage || interno.imageMessage || interno.documentMessage;
  if (!conteudo) return null;
  const tipo = interno.audioMessage ? 'audio' : interno.imageMessage ? 'imagem' : 'documento';
  const mimetype = conteudo.mimetype || '';
  if (tipo === 'documento' && !/pdf|image/.test(mimetype)) return null;
  const alvo = { ...m, message: interno };
  return {
    tipo,
    mimetype,
    baixar: () => downloadMediaMessage(alvo, 'buffer', {}, { logger, reuploadRequest: sock?.updateMediaMessage }),
  };
}

// Conectar pelo número (sem câmera): o WhatsApp do celular pede um código de 8 letras.
export async function conectarPorCodigo(numero) {
  let digitos = String(numero || '').replace(/\D/g, '');
  if (digitos.length === 10 || digitos.length === 11) digitos = '55' + digitos;
  if (digitos.length < 12) throw new Error('Digite o número com DDD, por exemplo 17 99999-9999.');
  if (temSessaoSalva()) throw new Error('Já existe um WhatsApp conectado. Desconecte antes.');
  try { sock?.end(undefined); } catch { /* ignora */ }
  sock = null;
  numeroPareamento = digitos;
  estado.codigo = null;
  return conectarWhatsapp();
}

export async function conectarWhatsapp() {
  if (sock && ['conectado', 'conectando', 'aguardando_qr', 'aguardando_codigo'].includes(estado.situacao)) {
    return statusWhatsapp();
  }
  estado.situacao = 'conectando';
  estado.erro = null;

  const { state, saveCreds } = await useMultiFileAuthState(PASTA_SESSAO);
  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    /* usa a versão embutida */
  }

  const atual = makeWASocket({
    ...(version ? { version } : {}),
    // v5.0: chaves com cache em memória (evita sessão corrompida por gravações simultâneas, causa do "Bad MAC")
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    logger,
    browser: Browsers.ubuntu('Central SEMINAD'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    // v5.0: devolve ao WhatsApp a mensagem que a pessoa não conseguiu abrir, para ele reenviar
    getMessage: async (key) => enviadasRecentes.get(key?.id) || undefined,
  });
  sock = atual;

  atual.ev.on('creds.update', saveCreds);

  atual.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (sock !== atual) return; // conexão antiga, ignorar
    if (qr && numeroPareamento) {
      const numero = numeroPareamento;
      numeroPareamento = null;
      try {
        const codigo = await atual.requestPairingCode(numero);
        estado.codigo = codigo?.match(/.{1,4}/g)?.join('-') || codigo;
        estado.qr = null;
        estado.situacao = 'aguardando_codigo';
      } catch (e) {
        estado.erro = 'Não foi possível gerar o código: ' + e.message;
      }
      return;
    }
    if (qr && estado.situacao !== 'aguardando_codigo') {
      estado.situacao = 'aguardando_qr';
      estado.qr = await QRCode.toDataURL(qr, { margin: 1, width: 300 });
    }
    if (connection === 'open') {
      tentativas = 0;
      estado.situacao = 'conectado';
      estado.qr = null;
      estado.codigo = null;
      estado.numero = sock.user?.id?.split(':')[0]?.split('@')[0] || null;
      estado.nome = sock.user?.name || null;
      console.log(`[whatsapp] conectado como ${estado.numero}`);
      try {
        const pn = sock.user?.id, lid = sock.user?.lid;
        if (pn && lid) guardarLid(lid, pn);
      } catch { /* ignora */ }
      // v5.0: depois de reconectar, responde quem ficou esperando durante a queda
      setTimeout(() => varrerPendentes({ horas: HORAS_RECUPERAR }).catch((e) => console.error('[atendente] varredura:', e.message)), 25000);
      setTimeout(() => { try { diagnosticarPendentes(); } catch (e) { console.error('[diagnostico]', e.message); } }, 20000);
      iniciarVarreduraPeriodica();
    }
    if (connection === 'close') {
      const codigo = lastDisconnect?.error?.output?.statusCode;
      anotarQueda(codigo, lastDisconnect?.error?.message || '');
      sock = null;
      estado.qr = null;
      if (codigo === DisconnectReason.loggedOut) {
        fs.rmSync(PASTA_SESSAO, { recursive: true, force: true });
        Object.assign(estado, { situacao: 'desconectado', codigo: null, numero: null, nome: null, erro: 'O WhatsApp foi desconectado pelo celular.' });
        return;
      }
      tentativas += 1;
      if (tentativas > 5) {
        // v5.1: não desiste mais. Continua tentando sozinho a cada 5 minutos.
        Object.assign(estado, { situacao: 'conectando', codigo: null, erro: 'A conexão caiu. Tentando de novo sozinho a cada 5 minutos.' });
        tentativas = 0;
        setTimeout(() => conectarWhatsapp().catch((e) => console.error('[whatsapp]', e.message)), 5 * 60 * 1000);
        return;
      }
      estado.situacao = 'conectando';
      setTimeout(() => conectarWhatsapp().catch((e) => console.error('[whatsapp]', e.message)), 3000 * tentativas);
    }
  });

  // v5.0: o WhatsApp informa a tradução código (@lid) → telefone
  atual.ev.on('lid-mapping.update', (mapa) => {
    for (const x of [].concat(mapa || [])) if (x?.lid && x?.pn) guardarLid(x.lid, x.pn);
  });
  atual.ev.on('contacts.upsert', (lista) => {
    for (const c of lista || []) {
      const lid = [c.lid, c.id].find((x) => ehLid(x));
      const pn = [c.phoneNumber, c.jid, c.id].find((x) => x && String(x).endsWith('@s.whatsapp.net'));
      if (lid && pn) guardarLid(lid, pn);
    }
  });

  atual.ev.on('messages.upsert', ({ messages, type }) => {
    for (const m of messages) {
      const jid = m.key?.remoteJid;
      if (!jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) continue;
      // v5.0: guarda o telefone de quem escreve com código @lid
      const alt = m.key.remoteJidAlt || m.key.senderPn || null;
      if (ehLid(jid) && alt && String(alt).endsWith('@s.whatsapp.net')) guardarLid(jid, alt);
      // v5.0: mensagem que chegou sem abrir. O WhatsApp pede o reenvio sozinho; aqui só anotamos.
      if (m.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT && !m.key.fromMe) {
        if (m.key.id && !naoAbertas.has(m.key.id)) {
          naoAbertas.set(m.key.id, jid);
          setTimeout(() => {
            if (naoAbertas.has(m.key.id)) {
              naoAbertas.delete(m.key.id);
              anotarNaoAbriu(m.pushName || jid);
            }
          }, 90000);
        }
        continue;
      }
      const texto = extrairTexto(m);
      if (!texto) continue;
      if (naoAbertas.delete(m.key.id)) anotarRecuperada();
      const horario = Number(m.messageTimestamp || Date.now() / 1000) * 1000;
      const info = { jid, jidAlt: alt, nome: m.pushName || null, texto, horario, id: m.key.id, midia: midiaDe(m) };
      registrarMensagem({ jid, nome: info.nome, id: m.key.id, deMim: !!m.key.fromMe, texto, horario });
      try {
        if (m.key.fromMe) {
          // alguém da equipe respondeu pelo celular ou WhatsApp Web: o atendente fica quieto nessa conversa
          if (!idsDoAtendente.has(m.key.id) && Date.now() - horario < 30 * 60 * 1000) equipeRespondeu(jid, texto);
        } else if (type === 'notify' || Date.now() - horario < HORAS_RECUPERAR * 3600e3) {
          // v5.0: também as mensagens entregues depois de uma queda (antes eram guardadas e ficavam sem resposta)
          aoReceberMensagem({ ...info, recuperada: type !== 'notify' || Date.now() - horario > 5 * 60 * 1000 }, acoesPara(jid, m.key));
        }
      } catch (e) {
        console.error('[atendente]', e.message);
      }
    }
  });

  usarBuscaDoWhatsapp(async (lid) => {
    const pn = await atual.signalRepository?.lidMapping?.getPNForLID?.(lid);
    return pn || null;
  });

  return statusWhatsapp();
}

export async function desconectarWhatsapp() {
  try {
    await sock?.logout();
  } catch {
    /* ignora */
  }
  sock = null;
  fs.rmSync(PASTA_SESSAO, { recursive: true, force: true });
  numeroPareamento = null;
  Object.assign(estado, { situacao: 'desconectado', qr: null, codigo: null, numero: null, nome: null, erro: null });
  return statusWhatsapp();
}

// Aceita um contato já salvo (ex.: 5517...@s.whatsapp.net) ou um número com DDD.
export async function resolverDestino(destino) {
  if (!sock || estado.situacao !== 'conectado') throw new Error('O WhatsApp não está conectado. Abra o painel e escaneie o QR Code.');
  if (String(destino).includes('@')) return destino;
  const internacional = String(destino).trim().startsWith('+');
  let digitos = String(destino).replace(/\D/g, '');
  if (!internacional && (digitos.length === 10 || digitos.length === 11)) digitos = '55' + digitos; // número brasileiro sem o 55
  const [achado] = await sock.onWhatsApp(digitos);
  if (!achado?.exists) throw new Error(`O número ${digitos} não tem WhatsApp.`);
  return achado.jid;
}

function acoesPara(jid, key) {
  return {
    enviar: (texto) => enviarTexto(jid, texto, { doAtendente: true }),
    enviarAudio: (id) => enviarAudio(jid, id),
    enviarPara: (destino, texto) => enviarTexto(destino, texto, { doAtendente: true }),
    digitando: async (sim) => { try { await sock?.sendPresenceUpdate(sim ? 'composing' : 'paused', jid); } catch { /* ignora */ } },
    marcarLida: async () => { try { await sock?.readMessages([key]); } catch { /* ignora */ } },
  };
}

// Envia um áudio da biblioteca. OGG vai como mensagem de voz; os outros formatos como arquivo de áudio.
export async function enviarAudio(destino, idAudio) {
  const a = lerAudio(idAudio);
  const jid = await resolverDestino(destino);
  const messageId = generateMessageIDV2(sock.user?.id);
  idsDoAtendente.add(messageId);
  const voz = a.mimetype === 'audio/ogg' || a.mimetype === 'audio/opus';
  const enviada = await sock.sendMessage(jid, { audio: a.buffer, mimetype: voz ? 'audio/ogg; codecs=opus' : a.mimetype, ptt: voz }, { messageId });
  lembrarEnviada(enviada);
  registrarMensagem({ jid, nome: null, id: enviada.key.id, deMim: true, texto: `[áudio enviado: ${a.titulo}]`, horario: Date.now() });
  contarEnvio(a.id);
  return { contato: jid, enviado: true, audio: a.titulo };
}

export async function enviarTexto(destino, texto, { doAtendente = false } = {}) {
  const jid = await resolverDestino(destino);
  const messageId = generateMessageIDV2(sock.user?.id);
  // v5.1: tudo o que sai pela própria Central (atendente, filas, Claude pelo conector) fica marcado,
  // para o eco não ser confundido com o Diretor escrevendo pelo celular. Só o celular pausa o atendente.
  if (idsDoAtendente.size > 5000) idsDoAtendente.clear();
  idsDoAtendente.add(messageId);
  const enviada = await sock.sendMessage(jid, { text: texto }, { messageId });
  lembrarEnviada(enviada);
  registrarMensagem({ jid, nome: null, id: enviada.key.id, deMim: true, texto, horario: Date.now() });
  return { contato: jid, enviada: true };
}

// ---------- Grupos, documentos e imagens (v4.7) ----------
const so = (t) => String(t || '').replace(/\D/g, '');
let cacheGrupos = { t: 0, lista: [] };

// Lista os grupos em que o WhatsApp da Secretaria está, com os participantes (número quando o WhatsApp informa)
export async function listarGrupos({ novo = false } = {}) {
  if (!sock || estado.situacao !== 'conectado') throw new Error('O WhatsApp não está conectado.');
  if (!novo && Date.now() - cacheGrupos.t < 10 * 60000) return cacheGrupos.lista;
  const todos = await sock.groupFetchAllParticipating();
  const meu = so(estado.numero);
  const lista = Object.values(todos).map((g) => ({
    id: g.id,
    nome: g.subject || '',
    participantes: (g.participants || [])
      .map((p) => {
        const jid = [p.phoneNumber, p.jid, p.id].find((x) => x && String(x).endsWith('@s.whatsapp.net')) || p.id;
        const tel = jid.endsWith('@s.whatsapp.net') ? so(jid.split('@')[0]) : null;
        return { jid, telefone: tel, admin: !!p.admin };
      })
      .filter((p) => p.telefone !== meu),
  }));
  cacheGrupos = { t: Date.now(), lista };
  return lista;
}

async function enviarConteudo(destino, conteudo, resumo) {
  const jid = String(destino).endsWith('@g.us') ? destino : await resolverDestino(destino);
  if (!sock) throw new Error('O WhatsApp não está conectado.');
  const messageId = generateMessageIDV2(sock.user?.id);
  idsDoAtendente.add(messageId);
  const enviada = await sock.sendMessage(jid, conteudo, { messageId });
  lembrarEnviada(enviada);
  registrarMensagem({ jid, nome: null, id: enviada.key.id, deMim: true, texto: resumo, horario: Date.now() });
  return { contato: jid, enviado: true };
}

export function enviarDocumento(destino, { buffer, nomeArquivo, mimetype = 'application/pdf', legenda = '' }) {
  return enviarConteudo(destino, { document: buffer, mimetype, fileName: nomeArquivo, caption: legenda || undefined }, `[documento enviado: ${nomeArquivo}]${legenda ? ' ' + legenda : ''}`);
}

export function enviarImagem(destino, { buffer, mimetype = 'image/jpeg', legenda = '' }) {
  return enviarConteudo(destino, { image: buffer, mimetype, caption: legenda || undefined }, `[imagem enviada] ${legenda}`);
}

export function enviarNoGrupo(grupoId, texto) {
  return enviarConteudo(grupoId, { text: texto }, texto);
}

// Mensagem de voz gerada a partir de texto (voz neural natural)
export async function enviarAudioFalado(destino, texto, voz = 'secretaria') {
  const { falar } = await import('./voz.js');
  const ogg = await falar(texto, voz);
  const r = await enviarConteudo(destino, { audio: ogg, mimetype: 'audio/ogg; codecs=opus', ptt: true }, `[áudio falado] ${texto}`);
  return { ...r, segundos: Math.round(ogg.length / 4000) };
}
