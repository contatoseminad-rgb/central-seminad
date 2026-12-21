import { instrucoesDoConector } from '../atendente.js';

export default {
  nome: 'base_de_conhecimento',
  titulo: 'Base de conhecimento do atendimento',
  descricao: 'Devolve as regras de atendimento do SEMINAD (preços, cursos, matrícula, objeções, quando encaminhar, como escrever no WhatsApp). Leia antes de responder qualquer conversa.',
  parametros: {},
  async executar() {
    return { instrucoes: instrucoesDoConector() };
  },
};
