# Regra de QA de entrega WooHub (obrigatória)

Nenhuma entrega WooHub é reportada como pronta sem QA logado completo
executado pelo time no ambiente de teste, ANTES de pedir teste ao Paulo.

Checklist mínimo, com evidência (screenshots + console) no relatório:

1. Login Mega Admin: só menu de plataforma (sem menu de cliente final),
   lateral clara e legível; screenshot desktop.
2. Login cliente de teste: só menu de cliente; rotas cruzadas bloqueadas
   (cliente não abre /dashboard/mega-admin; Mega não abre telas de cliente).
3. Criar instância ponta a ponta: criar → QR exibido → parear quando houver
   aparelho de teste (senão deixar QR pronto e declarar o ponto exato) →
   status coerente (conectada com número/ping reais) → no máximo 1 mensagem
   de teste ao próprio número, sem regredir botões/lista/enquete.
4. Telas mobile principais (~390px: login, dashboard, instâncias, QR,
   configurações) sem sobreposição de texto; screenshot de cada uma.
5. Console do navegador sem erros conhecidos: nada de
   `GET /api/tenants/usage` 400, polling `GET /api/sessions/<id>/qr`
   400/404 em instância conectada, nem 500 em `POST /api/sessions`.
6. Health 200 pós-deploy e imagem da stack conferida (a imagem nova está
   de fato rodando, não só buildada).

Se qualquer item falhar ou depender do celular/aprovação do Paulo, o
relatório diz exatamente o que falta — nunca "pronto" sem evidência.
