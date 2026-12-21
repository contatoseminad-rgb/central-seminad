import { z } from 'zod';
import { responderPeloPro } from '../atendente.js';
import { enviarTexto } from '../whatsapp.js';

export default {
  nome: 'responder_conversa',
  titulo: 'Responder uma conversa',
  descricao:
    'Envia a resposta do SEMINAD para uma conversa de conversas_aguardando_resposta (ou cria rascunho, se o Diretor deixou a função em Rascunho). Escreva como secretária no WhatsApp: curto, cordial, sem markdown. Se a base mandar passar para um humano, preencha encaminhar_ao_diretor com o resumo em uma linha e avise a pessoa com gentileza que a equipe continua por aqui.',
  parametros: {
    contato: z.string().describe('O campo contato vindo de conversas_aguardando_resposta'),
    texto: z.string().min(1).max(3000),
    encaminhar_ao_diretor: z.string().optional().describe('Resumo em uma linha, só quando for passar ao Diretor'),
    nao_sei: z.boolean().optional().describe('Fila de agentes: true quando você não sabe responder com segurança. Nada é enviado à pessoa; a Central chama o próximo agente com a sua nota.'),
    nota: z.string().max(1000).optional().describe('Nota para os outros agentes sobre esta conversa (o que a pessoa quer, o que já foi visto). Não é enviada à pessoa.'),
  },
  async executar({ contato, texto, encaminhar_ao_diretor, nao_sei, nota }) {
    return responderPeloPro({ contato, texto, encaminharResumo: encaminhar_ao_diretor, naoSei: !!nao_sei, nota: nota || '' }, (j, t) => enviarTexto(j, t, { doAtendente: true }));
  },
};
