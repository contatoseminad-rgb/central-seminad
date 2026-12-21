// Carrega a configuração. Precisa ser o primeiro import do server.js.
// 1) lê o arquivo .env da pasta do aplicativo, se existir
// 2) se faltar senha ou código do conector, cria sozinho e guarda em data/config.json
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

try {
  for (const linha of fs.readFileSync(path.join(RAIZ, '.env'), 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {
  /* sem .env, tudo bem */
}

// Os dados (WhatsApp, senha, chaves, histórico, conhecimento) moram FORA da pasta do app,
// para que qualquer atualização ou reinstalação nunca apague nada.
function pastaPadrao() {
  if (process.platform !== 'win32') return path.join(RAIZ, 'data');
  const docs = path.join(os.homedir(), 'Documents');
  return path.join(fs.existsSync(docs) ? docs : os.homedir(), 'Central SEMINAD - dados');
}
process.env.PASTA_DADOS ||= pastaPadrao();
const PASTA = process.env.PASTA_DADOS;
fs.mkdirSync(PASTA, { recursive: true });

// Mudança única: se ainda existe a pasta "data" antiga dentro do app, copia tudo para a nova pasta
const antiga = path.join(RAIZ, 'data');
if (path.resolve(antiga) !== path.resolve(PASTA) && fs.existsSync(path.join(antiga, 'config.json')) && !fs.existsSync(path.join(PASTA, 'config.json'))) {
  fs.cpSync(antiga, PASTA, { recursive: true });
  fs.renameSync(antiga, path.join(RAIZ, 'data (ja copiada para Documentos)'));
  console.log(`[dados] seus dados foram levados para: ${PASTA}`);
}

// A base de conhecimento também fica nos dados (o app traz só a versão inicial)
const conhecimento = path.join(PASTA, 'conhecimento.md');
const conhecimentoInicial = path.join(RAIZ, 'conhecimento', 'atendimento-seminad.md');
if (!fs.existsSync(conhecimento) && fs.existsSync(conhecimentoInicial)) fs.copyFileSync(conhecimentoInicial, conhecimento);
console.log(`[dados] pasta de dados: ${PASTA}`);

const arquivoConfig = path.join(process.env.PASTA_DADOS, 'config.json');
let salvo = {};
try {
  salvo = JSON.parse(fs.readFileSync(arquivoConfig, 'utf8'));
} catch {
  /* primeiro uso */
}

let criouSenha = false;
if (!process.env.PAINEL_SENHA) {
  salvo.PAINEL_SENHA ||= ((criouSenha = true), crypto.randomBytes(9).toString('base64url').replace(/[-_]/g, 'x').slice(0, 10));
  process.env.PAINEL_SENHA = salvo.PAINEL_SENHA;
}
if (!process.env.MCP_TOKEN) {
  salvo.MCP_TOKEN ||= crypto.randomBytes(24).toString('hex');
  process.env.MCP_TOKEN = salvo.MCP_TOKEN;
}
fs.writeFileSync(arquivoConfig, JSON.stringify(salvo, null, 2));

if (criouSenha) {
  fs.writeFileSync(
    path.join(RAIZ, 'SENHA-DO-PAINEL.txt'),
    `Senha da Central SEMINAD: ${salvo.PAINEL_SENHA}\r\nGuarde em local seguro e apague este arquivo se quiser.\r\n`
  );
}

export const novaSenhaCriada = criouSenha;
