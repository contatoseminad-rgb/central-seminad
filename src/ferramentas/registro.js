import { z } from 'zod';
import { consultarRegistro } from '../registro.js';

export default {
  nome: 'registro_da_central',
  titulo: 'Registro da Central',
  descricao: 'Consulta o registro de tudo o que a Central fez (respostas, encaminhamentos, mudanças de função), com busca por palavra ou departamento.',
  parametros: { busca: z.string().default(''), departamento: z.string().default(''), limite: z.number().int().min(1).max(200).default(50) },
  async executar({ busca, departamento, limite }) {
    return consultarRegistro({ busca, departamento, limite });
  },
};
