// Fila de envios em massa (comunicados, lembretes de aula, avisos de DP e de ausência).
// Sai devagar, só nos dias e horários permitidos, para proteger o número da Secretaria contra bloqueio.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';
import { podeEnviarAgora } from './horarios.js';

const fila = arquivoJson('fila-envios', { itens: [], enviadosHoje: { dia: '', total: 0 } });
const POR_MINUTO = 6; // uma mensagem a cada ~10 segundos
const LIMITE_DIA = 400;

export function enfileirar(itens, origem) {
  const f = fila.get();
  const lote = novoId();
  for (const it of itens) f.itens.push({ id: novoId(), lote, origem, criado: Date.now(), ...it });
  fila.salvar();
  registrar('secretaria', 'Envios na fila', `${itens.length} mensagem(ns): ${origem}`);
  return { lote, total: itens.length };
}

export function situacaoFila() {
  const f = fila.get();
  const porOrigem = {};
  for (const it of f.itens) porOrigem[it.origem] = (porOrigem[it.origem] || 0) + 1;
  return { naFila: f.itens.length, porOrigem, enviadosHoje: f.enviadosHoje };
}

export function cancelarLote(lote) {
  const f = fila.get();
  const antes = f.itens.length;
  f.itens = f.itens.filter((x) => x.lote !== lote);
  fila.salvar();
  return { cancelados: antes - f.itens.length };
}

// Chamado a cada minuto pelo agendador. "envia" recebe o item e manda (texto, documento, grupo...).
export async function rodarFila(envia) {
  const f = fila.get();
  if (!f.itens.length || !podeEnviarAgora()) return 0;
  const hoje = new Date().toISOString().slice(0, 10);
  if (f.enviadosHoje.dia !== hoje) f.enviadosHoje = { dia: hoje, total: 0 };
  let feitos = 0;
  while (f.itens.length && feitos < POR_MINUTO && f.enviadosHoje.total < LIMITE_DIA) {
    const it = f.itens.shift();
    fila.salvar();
    try {
      await envia(it);
      f.enviadosHoje.total++;
    } catch (e) {
      registrar('secretaria', 'Envio da fila falhou', `${it.nome || it.destino}: ${e.message}`.slice(0, 200));
    }
    feitos++;
    if (f.itens.length) await new Promise((ok) => setTimeout(ok, 8000 + Math.random() * 4000));
  }
  fila.salvar();
  return feitos;
}
