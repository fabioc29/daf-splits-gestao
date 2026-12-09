# Baixa de estoque da Nuvemshop

Uma notificação assinada `order/paid` em `/api/nuvemshop-pedido` consulta o pedido na Admin API. Para um pedido pago da vitrine vinculada, os SKUs `DAF-<id>-D<ml>` e `DAF-<id>-A<ml>` identificam o perfume e o volume de cada unidade. A baixa usa o estoque em mililitros da DAF Gestão, desconta a disponibilidade de APC quando vendido e respeita as reservas pendentes do CRM.

O RPC executa a baixa e grava o resultado do pedido na mesma transação. Ele mantém as revisões do painel e os preços e imagens do catálogo publicado. A tabela privada `daf_nuvemshop_stock_movements` registra os pedidos processados e os casos que precisam de revisão, com o ID do pedido, os SKUs, as quantidades e o status. Um pedido aplicado retorna `duplicate` em novos envios. Casos `unmapped` e `insufficient_stock` precisam de conciliação no painel antes do reenvio. A API registra somente IDs e status nos logs e solicita uma nova tentativa nesses casos.

## Ativação

1. Confirme o projeto Supabase usado pela implantação de produção da DAF Gestão, o estado compartilhado com CAS ativo e a presença da migração de pedidos do CRM. Aplique a migração de movimentações e confira a propagação primeiro em uma base de teste.
2. Instale o app de parceiro na Nuvemshop da DAF com `read_orders` e obtenha o ID e o token dessa instalação. A carga e a sincronização de produtos precisam de `write_products`. Cadastre as chaves na Vercel como variáveis exclusivas do servidor. A assinatura usa o segredo do app. Configure a integração para a loja de teste antes de instalar a notificação em produção.
3. Cadastre `order/paid` com a URL pública do endpoint. Use um pedido de teste com SKU vinculado e reenvie o evento para confirmar uma baixa única. Confira estoque insuficiente, SKUs ausentes e o painel após a sincronização.

Esta etapa cobre a baixa de perfume e o histórico técnico da baixa. O preparo, o financeiro, o estorno físico após cancelamentos e a atualização da vitrine da Nuvemshop após vendas no WhatsApp requerem fluxos próprios. Antes de exibir os novos produtos, trate a disponibilidade conjunta dos volumes na Nuvemshop. As variações compartilham os mesmos mililitros no estoque físico.
