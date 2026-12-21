import { listarFunil, contagemFunil } from '../funil.js';

export default {
  nome: 'funil_comercial',
  titulo: 'Funil comercial',
  descricao: 'Mostra quantas pessoas estão em cada etapa (interessado, conversando, inscrito, matriculado, aluno, perdido) e a lista dos contatos mais recentes.',
  parametros: {},
  async executar() {
    return { contagem: contagemFunil(), recentes: listarFunil().slice(0, 40) };
  },
};
