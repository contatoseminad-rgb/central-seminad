import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { PASTA_MIDIA } from '../atendente.js';

export default {
  nome: 'ver_arquivo_recebido',
  titulo: 'Ver imagem recebida',
  descricao: 'Mostra a imagem que a pessoa mandou no WhatsApp (o número do arquivo aparece na mensagem). Use para ler comprovantes de pagamento; se for comprovante, registre com registrar_comprovante.',
  parametros: { arquivo: z.string().describe('Número do arquivo citado na mensagem') },
  async executar({ arquivo }) {
    const id = String(arquivo).replace(/[^A-Za-z0-9_-]/g, '');
    for (const ext of ['jpg', 'png', 'webp', 'pdf']) {
      const f = path.join(PASTA_MIDIA, `${id}.${ext}`);
      if (!fs.existsSync(f)) continue;
      if (ext === 'pdf') return { aviso: 'É um PDF. Peça com gentileza uma foto ou print do comprovante, ou encaminhe à tesouraria.' };
      const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      return { __conteudo: [{ type: 'image', data: fs.readFileSync(f).toString('base64'), mimeType: mime }, { type: 'text', text: `Arquivo ${id}` }] };
    }
    return { erro: 'Arquivo não encontrado.' };
  },
};
