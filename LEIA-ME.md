# Central de Staff SEMINAD (versão 5.0)

Aplicativo web do Diretor: abre no computador, no iPhone e no Android, com o visual do portal do SEMINAD.

## O que já funciona (Etapa 1)
- Login do Diretor, menu lateral e cartões por departamento.
- WhatsApp por QR Code (computador) ou por código (celular).
- Funções com três posições: Desligada, Rascunho (você aprova) e Automática.
- Botão Pausar tudo, no topo.
- Atendimento da Secretaria pelo WhatsApp com a base de conhecimento do SEMINAD.
- Aprovações (rascunhos), Precisa do Diretor (pendências), Registro de tudo.
- Conexões: guarda as chaves de Claude, OpenAI, Manus, Sistema SEMINAD, InfinitePay, Melhor Envio, Apple e a pasta do Drive. As que serão usadas nas próximas etapas já podem ser preenchidas.
- Conhecimento editável pelo próprio app.
- Conector do Claude com 9 ferramentas (status, conversas, mensagens, funções, rascunhos, pendências, registro).

## Novidades da versão 5.0

- Ramais (menu novo): a Central passa a funcionar como uma central telefônica. A Recepção identifica a pessoa e o assunto e transfere ao ramal certo: Admissões, Secretaria acadêmica, Tesouraria (Milla), Livraria, Ouvidoria e Gabinete do Diretor.
  - Cada ramal tem o seu agente, o seu manual (editável no painel), só as ferramentas do seu setor, o seu modo (Automático ou Rascunho) e o seu cérebro (Haiku, Sonnet ou Opus).
  - Cada pessoa tem um caso aberto: se ela some e volta, continua com o mesmo ramal, com o histórico e o próximo passo anotado. Casos parados há 7 dias se fecham.
  - Um ramal pode passar a conversa para outro com um bilhete, sem a pessoa repetir nada.
  - Fiscal: confere cada resposta antes de sair. Troca "diploma" por "certificado", tira travessão e markdown, e barra promessa de MEC, "pagamento confirmado" e link da Stripe (pede reescrita; se não der, passa ao Diretor).
  - Link de conector exclusivo para cada ramal, só com as ferramentas daquele departamento.
  - Simulações no painel: conversas de teste com envio desligado e dados fictícios.
  - Para ligar: Ramais › Ligar os ramais (ou Ajustes › Cérebro › Ramais).
- WhatsApp mais estável:
  - Mensagens entregues depois de uma queda da conexão agora são respondidas (antes, tudo o que tinha mais de 5 minutos ficava sem resposta).
  - Depois de reconectar, a Central responde quem ficou esperando nas últimas 6 horas.
  - Chaves da sessão com cache (evita o erro "Bad MAC") e reenvio das mensagens que não abriram.
  - Saúde do WhatsApp no menu Ramais: quedas, motivo de cada queda, mensagens que não abriram, recuperadas.
- Contatos com código (@lid): a Central guarda a tradução código → telefone e acha o aluno no Sistema e no CRM. Se ainda não achar, o agente pede nome completo e CPF (ou e-mail) e liga a conversa ao cadastro; o nome precisa conferir com o do sistema.
- Link da Stripe nunca vai ao aluno (opção em Ramais): a Central segura o link e avisa o Diretor no WhatsApp pessoal.
- Quando o Diretor ou a equipe escreve na conversa pelo celular, os agentes ficam em silêncio nela (2 horas no modo Ramais, ajustável) e isso fica no registro.
- Base de conhecimento: valores de dezembro/2026 (Bacharel R$ 201, ou R$ 195 até o dia 10; Ciclo 1 presencial R$ 99, ou R$ 95 até o dia 10) aplicados uma única vez. A base antiga fica guardada como conhecimento.antes-da-5.0.md.
- Captação de inscrições (ramal de Admissões, em Ramais e em Funções): de hora em hora a Central confere no Sistema SEMINAD quem concluiu o cadastro pelo link e não pagou a inscrição, mesmo sem ter passado pelo WhatsApp. Faz o primeiro contato e até 2 lembretes (1 e 4 dias, ajustável), uma mensagem só por telefone (familiares juntos), abre o caso em Admissões para a resposta da pessoa cair direto lá, e percebe quando a inscrição é paga: boas-vindas (com o link do grupo da turma presencial, se cadastrado), funil em "inscrito" e aviso ao senhor para liberar o acesso. Começa em Rascunho. Cadastros que param no meio passam a aparecer quando o TI liberar a lista de inscrições (endpoint inscricoes/), sem precisar de nova versão.
- Conector: ferramentas novas ramais_da_central e captacao_de_inscricoes (ver ramais, casos e saúde do WhatsApp; concluir caso; rodar simulações).

## Correções da versão 4.9.1

- Corrigido o erro "tool_use ids were found without tool_result" quando o Claude atualizava o funil e encaminhava ao Diretor na mesma resposta.
- Gemini: modelo padrão passa a ser gemini-2.5-flash (o 2.0 foi desativado pelo Google).

## Novidades da versão 4.9

- Fila de agentes (menu novo Agentes; em Ajustes, cérebro "Fila de agentes"): até 3 agentes de IAs diferentes atendem o WhatsApp, um cobrindo o outro.
  - Tipos: Claude (cérebro API da Central), Agente do Claude Console (implantação com gatilho Manual, disparada na hora em que chega a mensagem), Outra IA no formato do ChatGPT (OpenAI, Gemini, Groq, DeepSeek, OpenRouter ou endereço próprio) e agente externo por webhook (n8n, Make, agente próprio).
  - Se o agente falhar (sem créditos, chave inválida, erro, demora) ou disser que não sabe, a Central chama o próximo. O último da fila encaminha ao Diretor.
  - Quem começou a conversa continua com ela até a pessoa ficar 20 minutos sem responder (ajustável).
  - Os agentes se conhecem (cada um recebe a lista da equipe) e deixam notas uns para os outros em cada conversa.
  - Aprendizados: os agentes aptos a aprender propõem; o Diretor aprova (ou escreve) no painel; os aprovados valem para todos os agentes aptos.
- Conector: responder_conversa ganhou nao_sei e nota (passar ao próximo agente) e há a ferramenta nova equipe_de_agentes.

## Novidades da versão 4.8

- Programação de aulas (menu novo): turmas por dia (1ª e 2ª aula), matérias, dias, avaliações e professores, no modelo do calendário em PDF, com versão para imprimir ou salvar em PDF. Cada turma é ligada ao grupo do WhatsApp.
- O lembrete de aula presencial agora diz a matéria e o professor do dia; o aviso de DP usa as datas da programação.
- Áudio com voz natural: a Central transforma texto em mensagem de voz (voz do Google quando o Gemini está conectado; reserva gratuita da Microsoft).
- Áudios enviados para a biblioteca viram mensagem de voz automaticamente (WAV, MP3 etc.).

## Novidades da versão 4.7

- Comunicados em massa (menu Comunicados): grupos, turmas presenciais, inadimplentes ou números avulsos, com {nome} e PDF/imagem. Sempre com prévia; só envia depois do seu clique ou do seu "pode mandar" no WhatsApp. Sai devagar e só no horário de envio.
- Documentos: programação e escala de aulas em PDF; a nova substitui a antiga. O atendente envia quando o aluno pede.
- Rotinas acadêmicas: lembrete de aula presencial (segunda, quinta e sábado, pelos grupos), aluno EAD ausente (precisa do endpoint do TI) e aviso de DP com a data da programação.
- Relatório de inadimplência no seu WhatsApp nos dias 5 e 15; alerta se o cérebro da Central parar.
- Cadastro de livros pelo Claude (loja_de_livros, acao salvar_livro).
- Lista completa de parcelas em aberto pelo conector (sistema_seminad, acao pendentes).

## Novidades da versão 4.5
- Pessoas da Equipe também recebem resposta na hora, tratadas como colegas; perguntas internas (aula, agenda, tarefas) vão para o Diretor.

## Novidades da versão 4.4
- Todas as funções prontas (nenhuma "em construção"). Painel de Conexões limpo: Google (Gmail, Drive e Agenda) funciona pelo Claude.
- Links úteis (Conexões › Nuvens e links): o atendente envia quando pedirem.

## Novidades da versão 4.3
- Ligação com o Sistema SEMINAD (API Externa): o atendente identifica o aluno pelo número do WhatsApp e responde sobre cursos, boletim e parcelas, e gera o link de pagamento (Pix, boleto ou cartão, via Stripe ou Asaas).
- Régua de cobrança passa a usar as parcelas reais do sistema, já com o link de Pix na mensagem.
- Modo Diretor: consultar aluno, ver inadimplentes e gerar/enviar link de mensalidade pelo WhatsApp.

## Novidades da versão 4.2
- Modo Diretor: o que o Prof. Isaías mandar do número pessoal (Ajustes › WhatsApp do Diretor) para o WhatsApp da Central, por texto ou áudio, vira comando para o secretário geral: resumo, pendências, agenda, CRM, tarefas, baixa de mensalidade, pedidos à equipe, mensagens a contatos, vendas da loja, financeiro e funções.

## Novidades da versão 4.1
- Ouvir áudios sem gastar: tenta Groq (grátis), depois Google Gemini (grátis) e só por último a OpenAI (paga). Se nenhum conseguir, o atendente pede com gentileza que a pessoa escreva.
- Botão 🎤 Gravar no painel (Tarefas e Equipe): o senhor fala e a Central escreve.

## Novidades da versão 4.0
- O atendente rápido (cérebro API) agora também guarda dados no CRM, vende livros (catálogo, frete, link), continua vendas da Loja InfinitePay e envia áudios da biblioteca.
- Loja: remetente pessoa física (CPF), cotação com o código do serviço, endereço completo do comprador, etiqueta comprada e gerada no Melhor Envio com o saldo da carteira, link da etiqueta enviado a quem posta (Equipe), rastreio enviado ao comprador, aviso ao Diretor.
- Venda feita na Loja Online da InfinitePay: registre no painel (ou peça ao Claude) e a Central chama o comprador, cobra só o frete e gera a etiqueta.
- Biblioteca de áudios (por exemplo, gravados na Manus), enviados como mensagem de voz.
- Compras fora do Brasil: a Central avisa que vai pesquisar o frete e passa ao Diretor.

## Novidades da versão 3.3
- Pedidos à equipe feitos fora do expediente ficam agendados e saem sozinhos no começo do próximo expediente.

## Novidades da versão 3.2
- Equipe do Diretor: cadastro de quem trabalha com o senhor (nome, função, WhatsApp, assuntos). O Claude chama essas pessoas pelo WhatsApp para pedir serviços e acompanha as respostas. Essas conversas não são tratadas como atendimento de aluno.
- O atualizador agora só usa arquivos central-seminad-v....zip (não confunde mais com a cópia de segurança).
- A cópia de segurança agora se chama copia-de-seguranca-central-....zip.

## Novidades da versão 3.1
- Cópia de segurança completa em Ajustes (baixar e restaurar).
- Pronta para rodar na nuvem (Railway) com o mesmo endereço fixo: o conector do Claude e o app do celular não mudam.
- publicar-no-railway.bat: publica a Central no Railway em 6 passos.

## Novidades da Etapa 3 (versão 3.0)
- CRM, o secretário geral: uma ficha para cada pessoa, com curso, mensalidade, etiquetas, histórico e tarefas. Quem escreve no WhatsApp ganha ficha sozinho. Importa e exporta planilha (CSV).
- Régua de cobrança: lembretes 3 dias antes, no dia, 3 e 10 dias depois, sempre com o link da área do aluno. No limite de parcelas em aberto, oferece conversa com o Diretor.
- Comprovante confirmado dá baixa na ficha do aluno e entra na contabilidade.
- Contabilidade: lançamentos, importação de extrato OFX ou CSV, resumo por mês e por categoria.
- Loja de livros: catálogo, frete pelo Melhor Envio, link da InfinitePay (só livros) e pedidos com baixa automática.
- Endereço fixo: o token do ngrok pode ser colado com o comando inteiro; ngrok antigo é fechado sozinho; erros aparecem no Início.
- Conector do Claude com 21 ferramentas.

## Novidades da Etapa 2A
- Ouvir áudios: transcreve com a chave da OpenAI e responde por escrito.
- Comprovantes: lê valor, data e pagador de fotos e PDFs; lista em Comprovantes para você dar baixa.
- Funil comercial: a Central marca a etapa de cada pessoa e faz retornos em 2 e 7 dias sem resposta.
- Agenda do Diretor: você define os horários; a Central oferece, marca, avisa e lembra 24h e 1h antes. Assinatura .ics para ver no iPhone e no Google Agenda.
- Resumo das 7h no seu WhatsApp pessoal (defina o número em Ajustes).
- Dias e horários permitidos para mensagens por iniciativa da Central (padrão: nunca aos domingos, só das 8h às 20h).

## Próximas etapas
- Endereço fixo gratuito pelo ngrok (cartão em Conexões).

## Próximas etapas (continuação)
- Etapa 2B: Google (Agenda, Gmail, Meet, Drive), agenda pessoal do iCloud, links de nuvem como memória.
- Etapa 3: Sistema SEMINAD (notas e mensalidades), régua de cobrança, InfinitePay, Melhor Envio, Manus.

## Onde ficam seus dados
Tudo o que é seu (WhatsApp conectado, senha, chaves, histórico, agenda, conhecimento) fica em
`Documentos\Central SEMINAD - dados`, fora da pasta do app. Atualizar ou reinstalar o app nunca apaga nada.

## Atualizar (daqui para frente, sempre assim)
1. Baixe o zip novo (central-seminad-....zip) e deixe na pasta Downloads.
2. Feche a janela preta da Central.
3. Dê dois cliques em `atualizar-central.bat`. Ele troca só o programa e abre a Central de novo.

## Cérebro do atendimento
- Plano Pro (padrão): a tarefa agendada no Claude responde a cada hora pelo conector, sem créditos.
- API: resposta na hora, usando créditos da chave do Claude.

## Mudar o que a Central sabe
Menu Conhecimento (o arquivo fica em `Documentos\Central SEMINAD - dados\conhecimento.md`).

## Versão 5.1 (21/12/2026)
- Mensagens enviadas pela própria Central ou pelo Claude (conector) não pausam mais o atendente. Antes, cada envio por fora deixava a conversa 2 horas sem resposta automática.
- Só mensagem escrita pelo celular do SEMINAD pausa o atendente naquela conversa.
- Saudações ("a paz do Senhor", "bom dia") nunca ficam sem resposta.
- Aluno é achado no Sistema mesmo com o telefone cadastrado com espaços ou parênteses.
- Nova função "Avisar pagamento registrado": de hora em hora, quando o Sistema registra o pagamento de uma parcela, a Central agradece ao aluno.
- Números do exterior (+34, +54) não ganham mais o 55 do Brasil.
- O WhatsApp não desiste de reconectar: tenta de novo sozinho a cada 5 minutos.
- A senha do painel não aparece mais no registro do Railway.
