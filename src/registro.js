// Registro de tudo o que a Central fez, com o motivo. Guarda os últimos 5.000 eventos.
import { arquivoJson, novoId } from './dados.js';

const log = arquivoJson('registro', []);
const LIMITE = 5000;

export function registrar(departamento, acao, detalhe = '', contato = null) {
  const lista = log.get();
  lista.push({ id: novoId(), quando: new Date().toISOString(), departamento, acao, detalhe: String(detalhe).slice(0, 500), contato });
  if (lista.length > LIMITE) lista.splice(0, lista.length - LIMITE);
  log.salvar();
}

export function consultarRegistro({ busca = '', departamento = '', limite = 100 } = {}) {
  const t = busca.toLowerCase();
  return log
    .get()
    .filter((e) => !departamento || e.departamento === departamento)
    .filter((e) => !t || `${e.acao} ${e.detalhe} ${e.contato || ''}`.toLowerCase().includes(t))
    .slice(-limite)
    .reverse();
}
