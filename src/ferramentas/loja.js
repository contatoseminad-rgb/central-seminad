import { z } from 'zod';
import { salvarLivro, listarLivros, cotarFrete, criarPedido, listarPedidos, registrarVendaDaLoja, comprarEtiqueta, pedidoEmAberto } from '../loja.js';
import { modoDe } from '../funcoes.js';
import { criarAprovacao } from '../filas.js';

const itens = z.array(z.object({ livroId: z.string().describe('id ou título do catálogo'), quantidade: z.number().default(1) }));
const destinatario = z.object({ nome: z.string(), cpf: z.string(), telefone: z.string().optional(), email: z.string().optional(), cep: z.string(), rua: z.string(), numero: z.string(), complemento: z.string().optional(), bairro: z.string(), cidade: z.string(), uf: z.string() });

export default {
  nome: 'loja_de_livros',
  titulo: 'Loja de livros',
  descricao:
    'acao=catalogo lista os livros; acao=frete calcula pelo Melhor Envio (cep, itens) e devolve servicoId, serviço, preço e prazo; acao=link cria o link da InfinitePay com livros + frete escolhido (precisa de frete com servicoId e destinatario completo com CPF; se a pessoa já pagou os livros na Loja InfinitePay, deixe itens vazio e passe contato: o link sai só do frete); acao=pedidos lista os pedidos; acao=venda_infinitepay registra uma venda feita na Loja Online da InfinitePay (nome, telefone, itens) e a Central pede o endereço ao comprador; acao=etiqueta gera de novo a etiqueta de um pedido pago (id); acao=salvar_livro cadastra ou edita um livro do catálogo (livro: titulo, autor, preco, peso em kg, largura, altura e comprimento em cm, estoque, descricao; com id edita), só por ordem do Diretor. Somente livros e frete, nunca mensalidade ou inscrição. Envie o link à pessoa com responder_conversa.',
  parametros: {
    acao: z.enum(['catalogo', 'frete', 'link', 'pedidos', 'venda_infinitepay', 'etiqueta', 'salvar_livro']),
    livro: z.object({ id: z.string().optional(), titulo: z.string(), autor: z.string().optional(), preco: z.number(), peso: z.number(), largura: z.number(), altura: z.number(), comprimento: z.number(), estoque: z.number().optional(), descricao: z.string().optional(), ativo: z.boolean().optional() }).optional(),
    contato: z.string().optional(),
    nome: z.string().optional(),
    telefone: z.string().optional(),
    cep: z.string().optional(),
    itens: itens.optional(),
    frete: z.object({ servicoId: z.number(), servico: z.string().optional(), preco: z.number() }).optional(),
    destinatario: destinatario.optional(),
    valor_pago: z.number().optional(),
    id: z.string().optional(),
  },
  async executar(a) {
    if (a.acao === 'catalogo') return listarLivros({ ativos: true }).map(({ id, titulo, autor, preco, estoque, descricao }) => ({ id, titulo, autor, preco, estoque, descricao }));
    if (a.acao === 'pedidos') return listarPedidos().slice(0, 50);
    if (a.acao === 'venda_infinitepay') return registrarVendaDaLoja({ nome: a.nome, telefone: a.telefone, itens: a.itens, valorPago: a.valor_pago });
    if (a.acao === 'etiqueta') return comprarEtiqueta(a.id);
    if (a.acao === 'salvar_livro') return salvarLivro(a.livro || {});
    const modo = modoDe('loja.vendas');
    if (modo === 'desligado') return { aviso: 'A loja está desligada pelo Diretor. Diga que a secretaria vai retornar.' };
    const ped = a.contato ? pedidoEmAberto(a.contato) : null;
    if (a.acao === 'frete') return cotarFrete({ cepDestino: a.cep, itens: a.itens?.length ? a.itens : ped?.itens || [] });
    const p = await criarPedido({ contato: a.contato, nome: a.destinatario?.nome || a.nome, itens: a.itens, frete: a.frete, destinatario: a.destinatario, pedidoExistente: ped?.status === 'pago_sem_frete' ? ped.id : null });
    if (p.faltaInformar) return p;
    if (modo === 'rascunho') {
      criarAprovacao({ funcao: 'loja.vendas', departamento: 'loja', contato: a.contato, nome: a.nome, texto: `Segue o link para pagamento (${p.valorCobrado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}): ${p.link}`, motivo: 'Link da loja para aprovar' });
      return { ok: true, rascunho: true, aviso: 'O link foi para aprovação do Diretor. Diga que a secretaria envia o link em seguida.' };
    }
    return { ok: true, link: p.link, valor: p.valorCobrado, pedido: p.id };
  },
};
