import { z } from 'zod';
import { enviarAudioFalado } from '../whatsapp.js';
import { VOZES } from '../voz.js';

export default {
  nome: 'audio_falado',
  titulo: 'Enviar áudio com voz natural',
  descricao: `Transforma um texto em mensagem de voz natural (não robótica) e envia pelo WhatsApp da Secretaria. destino = número com DDD ou nome de quem já conversou; voz: ${Object.entries(VOZES).filter(([k]) => !['thalita', 'francisca', 'antonio'].includes(k)).map(([k, v]) => `${k} (${v.descricao})`).join('; ')}. Escreva o texto como fala natural, com pontuação. Só envie quando o Diretor pedir.`,
  parametros: { destino: z.string(), texto: z.string(), voz: z.enum(['secretaria', 'suave', 'firme', 'masculina']).optional() },
  async executar(a) {
    return enviarAudioFalado(a.destino, a.texto, a.voz || 'secretaria');
  },
};
