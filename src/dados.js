// Guarda pequenas coleções em arquivos JSON dentro de data/. Simples de copiar e fazer backup.
import fs from 'node:fs';
import path from 'node:path';

const PASTA = () => process.env.PASTA_DADOS || path.resolve('data');

export function arquivoJson(nome, padrao) {
  const arquivo = path.join(PASTA(), nome + '.json');
  let valor = structuredClone(padrao);
  try {
    const lido = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    valor = Array.isArray(padrao) ? lido : { ...valor, ...lido };
  } catch {
    /* primeiro uso */
  }
  let agendado = null;
  return {
    get: () => valor,
    set: (novo) => {
      valor = novo;
      salvar();
    },
    salvar,
    salvarAgora,
  };
  function salvar() {
    if (agendado) return;
    agendado = setTimeout(() => {
      agendado = null;
      salvarAgora();
    }, 300);
  }
  function salvarAgora() {
    fs.mkdirSync(PASTA(), { recursive: true });
    const tmp = arquivo + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(valor, null, 2));
    fs.renameSync(tmp, arquivo);
  }
}

export function novoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}
