import { z } from 'zod';
import { listarAudios } from '../audios.js';
import { enviarAudio } from '../whatsapp.js';

export default {
  nome: 'biblioteca_de_audios',
  titulo: 'Biblioteca de áudios',
  descricao: 'Áudios prontos do SEMINAD (por exemplo, gravados na Manus) para responder dúvidas frequentes. acao=listar mostra id, título e assuntos; acao=enviar manda um áudio para a pessoa (contato exatamente como veio da lista de conversas, audio_id). Envie só quando a dúvida for exatamente o assunto do áudio, e escreva uma frase curta junto com responder_conversa.',
  parametros: { acao: z.enum(['listar', 'enviar']), contato: z.string().optional(), audio_id: z.string().optional() },
  async executar(a) {
    if (a.acao === 'listar') return listarAudios().map(({ id, titulo, assuntos, envios }) => ({ id, titulo, assuntos, envios }));
    return enviarAudio(a.contato, a.audio_id);
  },
};
