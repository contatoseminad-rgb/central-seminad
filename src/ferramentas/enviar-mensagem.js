import { z } from 'zod';
import { enviarTexto } from '../whatsapp.js';
import { encontrarConversa } from '../store.js';

export default {
  nome: 'enviar_mensagem',
  titulo: 'Enviar mensagem',
  descricao:
    'Envia uma mensagem de texto pelo WhatsApp do SEMINAD. O destino pode ser o identificador vindo de listar_conversas, o nome de um contato que já conversou, ou um número com DDD. Confirme o texto com o usuário antes de enviar.',
  parametros: {
    destino: z.string().describe('Identificador, nome ou número com DDD'),
    texto: z.string().min(1).max(4000).describe('Texto da mensagem'),
  },
  async executar({ destino, texto }) {
    const conhecida = /[a-zA-Z]/.test(destino) && !destino.includes('@') ? encontrarConversa(destino) : null;
    return enviarTexto(conhecida ? conhecida.jid : destino, texto);
  },
};
