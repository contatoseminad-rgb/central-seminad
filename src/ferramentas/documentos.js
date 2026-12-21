import { z } from 'zod';
import { listarDocumentos, apagarDocumento, CATEGORIAS } from '../documentos.js';

export default {
  nome: 'documentos_do_seminad',
  titulo: 'Biblioteca de documentos (programação, escala, calendário)',
  descricao: `acao=listar mostra os PDFs e imagens guardados (categorias: ${CATEGORIAS.map((c) => c.id).join(', ')}); acao=apagar remove um (id), só por ordem do Diretor. Para subir um novo, o Diretor usa o painel em Documentos. Para enviar a alguém, use comunicados (campo documento) ou peça pelo Modo Diretor.`,
  parametros: { acao: z.enum(['listar', 'apagar']), id: z.string().optional() },
  async executar(a) {
    if (a.acao === 'apagar') return { ok: apagarDocumento(a.id) };
    return listarDocumentos().map(({ id, titulo, categoria, descricao, criado, envios }) => ({ id, titulo, categoria, descricao, criado, envios }));
  },
};
