import { z } from 'zod';
import { listarAprovacoes, tirarAprovacao, encaminharAoDiretor } from '../filas.js';
import { enviarTexto } from '../whatsapp.js';
import { registrar } from '../registro.js';

export default {
  nome: 'rascunhos_para_aprovar',
  titulo: 'Rascunhos para aprovar',
  descricao:
    'Lista as respostas que a Central preparou em modo rascunho e permite enviar (com ou sem ajuste no texto) ou descartar. Só envie depois que o Diretor aprovar o texto.',
  parametros: {
    acao: z.enum(['listar', 'enviar', 'descartar']).default('listar'),
    id: z.string().optional(),
    texto: z.string().optional().describe('Texto ajustado, se o Diretor pediu mudança'),
  },
  async executar({ acao, id, texto }) {
    if (acao !== 'listar') {
      const a = tirarAprovacao(id);
      if (!a) return { erro: 'Rascunho não encontrado ou já tratado.' };
      if (acao === 'enviar') {
        const final = (texto || a.texto).trim();
        await enviarTexto(a.contato, final, { doAtendente: true });
        if (a.motivo?.startsWith('Encaminhar ao Diretor')) encaminharAoDiretor({ departamento: a.departamento, contato: a.contato, nome: a.nome, resumo: a.motivo.replace('Encaminhar ao Diretor: ', '') });
        registrar(a.departamento, 'Rascunho aprovado pelo Claude (pedido do Diretor)', final.slice(0, 160), a.nome || a.contato);
      } else registrar(a.departamento, 'Rascunho descartado', a.texto.slice(0, 120), a.nome || a.contato);
    }
    return listarAprovacoes();
  },
};
