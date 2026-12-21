// Agenda do Diretor: horários que ele libera, compromissos marcados pela Central, lembretes e assinatura (.ics)
// para os compromissos aparecerem no calendário do iPhone ou do Google.
import crypto from 'node:crypto';
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';
import { modoDe } from './funcoes.js';
import { dataSP, formatarSP, agoraSP } from './horarios.js';

const dados = arquivoJson('agenda', {
  disponibilidade: [], // { dia: 0-6, inicio: "09:00", fim: "12:00", tipo: "presencial" | "virtual" | "ambos" }
  duracaoMin: 30,
  antecedenciaHoras: 12,
  localPresencial: 'Sede do SEMINAD: Rua José Urias Fortes, 534, Jardim Panorama, São José do Rio Preto, SP',
  linkVirtual: '',
  compromissos: [],
  tokenIcs: crypto.randomBytes(16).toString('hex'),
});
if (!dados.get().tokenIcs) {
  dados.get().tokenIcs = crypto.randomBytes(16).toString('hex');
  dados.salvar();
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export function painelAgenda() {
  const d = dados.get();
  return {
    disponibilidade: d.disponibilidade,
    duracaoMin: d.duracaoMin,
    antecedenciaHoras: d.antecedenciaHoras,
    localPresencial: d.localPresencial,
    linkVirtual: d.linkVirtual,
    tokenIcs: d.tokenIcs,
    compromissos: d.compromissos.filter((c) => c.status !== 'cancelado' && new Date(c.fim) > Date.now() - 86400e3).sort((a, b) => (a.inicio < b.inicio ? -1 : 1)),
  };
}

export function salvarConfigAgenda(p = {}) {
  const d = dados.get();
  if (Array.isArray(p.disponibilidade)) {
    d.disponibilidade = p.disponibilidade
      .filter((x) => x && x.dia >= 0 && x.dia <= 6 && /^\d\d:\d\d$/.test(x.inicio) && /^\d\d:\d\d$/.test(x.fim) && x.inicio < x.fim)
      .map((x) => ({ dia: Number(x.dia), inicio: x.inicio, fim: x.fim, tipo: ['presencial', 'virtual', 'ambos'].includes(x.tipo) ? x.tipo : 'ambos' }))
      .slice(0, 50);
  }
  if ([15, 20, 30, 45, 60, 90].includes(Number(p.duracaoMin))) d.duracaoMin = Number(p.duracaoMin);
  if (Number(p.antecedenciaHoras) >= 0) d.antecedenciaHoras = Math.min(Number(p.antecedenciaHoras), 168);
  if (typeof p.localPresencial === 'string') d.localPresencial = p.localPresencial.slice(0, 300);
  if (typeof p.linkVirtual === 'string') d.linkVirtual = /^https?:\/\//.test(p.linkVirtual) || !p.linkVirtual ? p.linkVirtual.slice(0, 500) : d.linkVirtual;
  dados.salvar();
  registrar('direcao', 'Agenda do Diretor atualizada', `${d.disponibilidade.length} faixas de horário`);
  return painelAgenda();
}

function ocupado(inicio, fim) {
  return dados.get().compromissos.some((c) => c.status !== 'cancelado' && new Date(c.inicio) < fim && new Date(c.fim) > inicio);
}

export function horariosLivres({ tipo = 'ambos', dias = 14, maximo = 10 } = {}) {
  const d = dados.get();
  const limite = Date.now() + d.antecedenciaHoras * 3600e3;
  const livres = [];
  for (let i = 0; i <= dias && livres.length < maximo; i++) {
    const dia = new Date(Date.now() + i * 86400e3);
    const { data } = agoraSP(dia);
    const diaSemana = new Date(`${data}T12:00:00-03:00`).getUTCDay();
    const faixas = d.disponibilidade.filter((f) => f.dia === diaSemana && (tipo === 'ambos' || f.tipo === 'ambos' || f.tipo === tipo)).sort((a, b) => (a.inicio < b.inicio ? -1 : 1));
    for (const f of faixas) {
      let ini = dataSP(data, f.inicio);
      const fimFaixa = dataSP(data, f.fim);
      while (ini.getTime() + d.duracaoMin * 60e3 <= fimFaixa.getTime() && livres.length < maximo) {
        const fim = new Date(ini.getTime() + d.duracaoMin * 60e3);
        if (ini.getTime() >= limite && !ocupado(ini, fim)) livres.push({ inicio: ini.toISOString(), texto: formatarSP(ini), tipo: f.tipo });
        ini = fim;
      }
    }
  }
  return livres;
}

export function agendar({ contato, nome, inicio, tipo, assunto }) {
  const d = dados.get();
  const ini = new Date(inicio);
  if (isNaN(ini)) throw new Error('Horário inválido.');
  const fim = new Date(ini.getTime() + d.duracaoMin * 60e3);
  const valido = horariosLivres({ tipo: tipo || 'ambos', dias: 30, maximo: 500 }).some((h) => h.inicio === ini.toISOString());
  if (!valido) throw new Error('Esse horário não está mais livre. Ofereça outro.');
  const confirmado = modoDe('direcao.agenda') === 'automatico';
  const c = {
    id: novoId(),
    contato,
    nome: nome || '',
    inicio: ini.toISOString(),
    fim: fim.toISOString(),
    tipo: tipo === 'virtual' ? 'virtual' : 'presencial',
    assunto: String(assunto || 'Atendimento com o Diretor').slice(0, 200),
    status: confirmado ? 'confirmado' : 'pendente',
    lembretes: {},
    criado: new Date().toISOString(),
  };
  d.compromissos.push(c);
  dados.salvar();
  registrar('direcao', confirmado ? 'Compromisso marcado' : 'Compromisso aguardando sua confirmação', `${formatarSP(ini)} · ${c.assunto}`, nome || contato);
  return { ...c, quando: formatarSP(ini), local: c.tipo === 'virtual' ? d.linkVirtual || 'link enviado pela secretaria' : d.localPresencial };
}

export function mudarCompromisso(id, status) {
  const c = dados.get().compromissos.find((x) => x.id === id);
  if (!c) throw new Error('Compromisso não encontrado.');
  if (!['confirmado', 'cancelado'].includes(status)) throw new Error('Situação inválida.');
  c.status = status;
  dados.salvar();
  registrar('direcao', status === 'confirmado' ? 'Compromisso confirmado' : 'Compromisso cancelado', `${formatarSP(c.inicio)} · ${c.assunto}`, c.nome || c.contato);
  return c;
}

export function textoConfirmacao(c) {
  const d = dados.get();
  const onde = c.tipo === 'virtual' ? (d.linkVirtual ? `Reunião virtual: ${d.linkVirtual}` : 'Reunião virtual: o link será enviado antes do horário.') : `Local: ${d.localPresencial}`;
  return `Seu horário com o Prof. Isaías Ferreira está confirmado para ${formatarSP(c.inicio)}.\n${onde}\nSe precisar remarcar, é só avisar por aqui.`;
}

export function textoCancelamento(c) {
  return `Precisamos desmarcar o horário de ${formatarSP(c.inicio)} com o Prof. Isaías. Pedimos desculpas. Quer escolher outro horário?`;
}

// Lembretes 24 horas e 1 hora antes, para compromissos confirmados.
export async function enviarLembretes(enviar) {
  const d = dados.get();
  for (const c of d.compromissos) {
    if (c.status !== 'confirmado' || !c.contato) continue;
    const falta = new Date(c.inicio) - Date.now();
    const hora = agoraSP().hora;
    if (!c.lembretes.d1 && falta < 24 * 3600e3 && falta > 3 * 3600e3 && hora >= 8 && hora < 20) {
      c.lembretes.d1 = true;
      dados.salvar();
      await enviar(c.contato, `Lembrete: amanhã você tem um horário com o Prof. Isaías Ferreira, ${formatarSP(c.inicio, { weekday: 'long', hour: '2-digit', minute: '2-digit' })}. Podemos confirmar sua presença?`);
      registrar('direcao', 'Lembrete de 24h enviado', formatarSP(c.inicio), c.nome || c.contato);
    }
    if (!c.lembretes.h1 && falta < 75 * 60e3 && falta > 20 * 60e3) {
      c.lembretes.h1 = true;
      dados.salvar();
      const onde = c.tipo === 'virtual' && d.linkVirtual ? ` O link da reunião é ${d.linkVirtual}` : '';
      await enviar(c.contato, `Seu horário com o Prof. Isaías começa daqui a pouco, às ${formatarSP(c.inicio, { hour: '2-digit', minute: '2-digit' })}.${onde}`);
      registrar('direcao', 'Lembrete de 1h enviado', formatarSP(c.inicio), c.nome || c.contato);
    }
  }
}

export function compromissosDoDia(dataISO) {
  return dados.get().compromissos.filter((c) => c.status !== 'cancelado' && agoraSP(new Date(c.inicio)).data === dataISO);
}

// Calendário em formato .ics, para assinar no iPhone, no Google Agenda ou no Outlook.
export function ics(token) {
  const d = dados.get();
  if (!token || token !== d.tokenIcs) return null;
  const fmt = (iso) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (t) => String(t || '').replace(/[\\,;]/g, (m) => '\\' + m).replace(/\n/g, '\\n');
  const eventos = d.compromissos
    .filter((c) => c.status !== 'cancelado')
    .map((c) =>
      [
        'BEGIN:VEVENT',
        `UID:${c.id}@central-seminad`,
        `DTSTAMP:${fmt(c.criado)}`,
        `DTSTART:${fmt(c.inicio)}`,
        `DTEND:${fmt(c.fim)}`,
        `SUMMARY:${esc(`${c.status === 'pendente' ? '[A CONFIRMAR] ' : ''}${c.assunto} · ${c.nome || 'Contato'}`)}`,
        `LOCATION:${esc(c.tipo === 'virtual' ? d.linkVirtual || 'Virtual' : d.localPresencial)}`,
        `DESCRIPTION:${esc(`Marcado pela Central SEMINAD. Contato: ${c.contato.split('@')[0]}`)}`,
        'END:VEVENT',
      ].join('\r\n')
    );
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SEMINAD//Central//PT', 'X-WR-CALNAME:Agenda do Diretor (Central SEMINAD)', 'CALSCALE:GREGORIAN', ...eventos, 'END:VCALENDAR'].join('\r\n');
}

export { DIAS };
