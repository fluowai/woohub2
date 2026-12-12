# P0 — Estabilização do WooHub

## Autorização e Escopo
Este plano de estabilização (P0) foi autorizado em 2026-12-12. O trabalho segue o modelo de Branch + Pull Request. É estritamente proibido merge ou deploy sem a aprovação explícita do Paulo. O serviço CajuPay permanece fora do escopo do WooHub e não deve ser misturado a este esforço.

## Estado Medido (2026-12-12)
A análise da base de código identificou as seguintes condições críticas:
- A branch padrão atual é `codex/central-license-installation`; não existem branches `main` ou `master`.
- O pipeline de CI/CD apenas dispara em `main` ou `master`, consequentemente, os testes automatizados nunca haviam sido executados.
- O comando `npm ci` falhava devido a um lockfile dessincronizado (erros de Missing: yaml@2.9.1).
- A verificação de estilo (`lint`) reportou 0 errors, mas 637 warnings pendentes.
- A execução local do `tsc` e dos testes estava bloqueada pela geração do Prisma Client no ambiente sandbox. Isso gerou 113 erros em cascata.
- Dos testes disponíveis, 68 passaram e apenas 7 arquivos permaneceram "verdes".
- Um teste específico de SSRF falhou exclusivamente por limitação de DNS do sandbox, não sendo considerado um defeito do código.

## Etapas de Execução
O plano é dividido em etapas sequenciais com estimativas de esforço:

| Etapa | Descrição | Estimativa |
|-------|-----------|------------|
| P0-1 | Consolidar o estado real da base | 0,5d (Concluído) |
| P0-2 | CI Verde (Correção do pipeline e lockfile) | 0,5d (Esta PR) |
| P0-3 | Baileys estável ou validação de RC + patches + smoke | 2-3d |
| P0-4 | Dependabot críticos (Prisma 5.22→7.10, Node, eslint 9→10, all-deps 41) | 3-5d |
| P0-5 | Baseline de warnings de lint | 2-4d |
| P0-6 | Banco único Postgres documentado | 0,5d |
| P0-7 | E2E real | 2-3d |
| P0-8 | Registro público fechado por padrão | 0,5d |

**Carga Total Estimada:** 11,5 a 17,5 dias úteis.

*Nota sobre P0-4:* As atualizações de dependências críticas devem ser executadas com um major por PR para manter a rastreabilidade e estabilidade.

## Decisões Técnicas Pendentes
As seguintes decisões são bloqueantes para etapas específicas do P0:
- **D5:** Definir o motor de mensagens (Baileys ou WAHA) antes de fechar a etapa P0-3.
- **D6:** Decidir se a licença `LICENSE_KEY` será mantida ou removida antes da etapa P0-7.
- **D11:** O investimento técnico já foi autorizado e não representa bloqueio.

## Escopo Excluído e Clarificações
- As decisões comerciais D1, D2, D3, D4, D7, D8, D9, D10 e D12 não travam a execução do P0.
- O prazo de 31/12/2027 relacionado à API legada da Orkesio não é confirmado. Essa data não deve ser usada como fato técnico ou prazo vinculante para este projeto.

## Próximos Passos
1. Submeter a PR da etapa P0-2 (CI Verde).
2. Aguardar aprovação do Paulo para merge.
3. Iniciar P0-3 após a conclusão de P0-2 e definição da D5.
4. Manter o fluxo de dependências (P0-4) separado por major.
5. Documentar a arquitetura do banco de dados (P0-6).
