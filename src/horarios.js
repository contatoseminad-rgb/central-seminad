// Horário de Brasília e regra de quando a Central pode mandar mensagens por iniciativa própria
// (retornos, lembretes, cobranças). Respostas a quem escreveu não seguem esta regra.
import { ajustes } from './funcoes.js';

export function agoraSP(d = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  const dias = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { dia: dias[p.weekday], hora: Number(p.hour), minuto: Number(p.minute), data: `${p.year}-${p.month}-${p.day}` };
}

export function podeEnviarAgora(d = new Date()) {
  const a = ajustes();
  const { dia, hora } = agoraSP(d);
  if ((a.diasSemEnvio || [0]).includes(dia)) return false;
  return hora >= (a.horaInicio ?? 8) && hora < (a.horaFim ?? 20);
}

// Converte "2026-11-26" + "09:30" (horário de Brasília) para Date. O Brasil não tem horário de verão desde 2019.
export function dataSP(dataISO, hhmm) {
  return new Date(`${dataISO}T${hhmm}:00-03:00`);
}

export function formatarSP(d, opcoes = { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) {
  return new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', ...opcoes });
}
