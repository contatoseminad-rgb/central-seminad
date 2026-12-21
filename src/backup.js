// Cópia de segurança completa dos dados da Central (WhatsApp, senha, chaves, CRM, histórico).
// Serve para levar a Central do PC para a nuvem sem reconectar nada.
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { registrar } from './registro.js';

const PASTA = () => process.env.PASTA_DADOS;

export function gerarBackup() {
  const zip = new AdmZip();
  const raiz = PASTA();
  const andar = (dir, rel = '') => {
    for (const nome of fs.readdirSync(dir)) {
      const cheio = path.join(dir, nome);
      const r = rel ? `${rel}/${nome}` : nome;
      const st = fs.statSync(cheio);
      if (st.isDirectory()) {
        if (r === 'midia') continue; // fotos e áudios recebidos ficam de fora (pesados e já lidos)
        andar(cheio, r);
      } else zip.addFile(r, fs.readFileSync(cheio));
    }
  };
  andar(raiz);
  registrar('direcao', 'Cópia de segurança baixada', '');
  return zip.toBuffer();
}

export function restaurarBackup(buffer) {
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new Error('Esse arquivo não é uma cópia de segurança da Central.');
  }
  const nomes = zip.getEntries().map((e) => e.entryName);
  if (!nomes.includes('config.json')) throw new Error('Esse arquivo não é uma cópia de segurança da Central.');
  const raiz = path.resolve(PASTA());
  for (const e of zip.getEntries()) {
    if (e.isDirectory) continue;
    const destino = path.resolve(raiz, e.entryName);
    if (!destino.startsWith(raiz + path.sep)) continue; // proteção contra caminhos estranhos
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, e.getData());
  }
  return { arquivos: nomes.length };
}
