// v5.0: o WhatsApp passou a identificar muitos contatos por um código (@lid) em vez do telefone.
// Aqui a Central guarda a tradução código → telefone, para achar o aluno no Sistema SEMINAD e no CRM.
import { arquivoJson } from './dados.js';

const dados = arquivoJson('lids', { mapa: {} }); // lid (só dígitos) -> telefone (só dígitos, com 55)
const so = (t) => String(t || '').replace(/\D/g, '');
const chaveLid = (jid) => so(String(jid || '').split('@')[0].split(':')[0]);

let buscarNoWhatsapp = null; // função do whatsapp.js que pergunta ao próprio WhatsApp
export function usarBuscaDoWhatsapp(fn) {
  buscarNoWhatsapp = fn;
}

export function ehLid(jid) {
  return String(jid || '').endsWith('@lid');
}

// Guarda o par código → telefone (aceita jids ou só dígitos)
export function guardarLid(lid, telefone) {
  const k = chaveLid(lid);
  let t = so(String(telefone || '').split('@')[0].split(':')[0]);
  if (!k || t.length < 10) return;
  if (t.length === 10 || t.length === 11) t = '55' + t;
  if (dados.get().mapa[k] === t) return;
  dados.get().mapa[k] = t;
  dados.salvar();
}

// Telefone (só dígitos) de um contato: direto se já for telefone; pelo mapa se for código
export function telefoneGuardado(jid) {
  if (!jid) return null;
  if (!ehLid(jid)) {
    const d = so(String(jid).split('@')[0].split(':')[0]);
    return d.length >= 10 ? d : null;
  }
  return dados.get().mapa[chaveLid(jid)] || null;
}

// Igual ao anterior, mas se não souber pergunta ao WhatsApp e guarda a resposta
export async function telefoneDe(jid) {
  const t = telefoneGuardado(jid);
  if (t || !ehLid(jid) || !buscarNoWhatsapp) return t;
  try {
    const pn = await buscarNoWhatsapp(jid);
    if (pn) {
      guardarLid(jid, pn);
      return telefoneGuardado(jid);
    }
  } catch {
    /* sem tradução por enquanto */
  }
  return null;
}

export function totalLids() {
  return Object.keys(dados.get().mapa).length;
}
