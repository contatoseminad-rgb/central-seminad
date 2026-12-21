import { statusWhatsapp } from '../whatsapp.js';

export default {
  nome: 'status_whatsapp',
  titulo: 'Status do WhatsApp',
  descricao: 'Mostra se o WhatsApp do SEMINAD está conectado e com qual número.',
  parametros: {},
  async executar() {
    const { situacao, numero, nome, erro } = statusWhatsapp();
    return { situacao, numero, nome, erro };
  },
};
