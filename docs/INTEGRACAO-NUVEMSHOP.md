# Baixa de estoque da Nuvemshop

Uma notificação assinada `order/paid` em `/api/nuvemshop-pedido` consulta o pedido na Admin API. Para um pedido pago da vitrine vinculada, os SKUs `DAF-<id>-D<ml>` e `DAF-<id>-A<ml>` identificam o perfume e o volume de cada unidade. A baixa usa o estoque em mililitros da DAF Gestão, desconta a disponibilidade de APC quando vendido e respeita as reservas pendentes do CRM.

O RPC executa a baixa e grava o resultado do pedido na mesma transação. Ele mantém as revisões do painel e os preços e imagens do catálogo publicado. A tabela privada `daf_nuvemshop_stock_movements` registra os pedidos processados e os casos que precisam de revisão, com o ID do pedido, os SKUs, as quantidades e o status. Um pedido aplicado retorna `duplicate` em novos envios. Casos `unmapped` e `insufficient_stock` precisam de conciliação no painel antes do reenvio. A API registra somente IDs e status nos logs e solicita uma nova tentativa nesses casos.

## Ativação

1. Confirme o projeto Supabase usado pela implantação da DAF Gestão, o estado compartilhado com CAS ativo e a presença da migração de pedidos do CRM. Aplique as migrações de movimentações e de instalação e confira a propagação em uma base de teste.
2. Cadastre `DAF_NUVEMSHOP_APP_ID`, `DAF_NUVEMSHOP_APP_SECRET`, `DAF_NUVEMSHOP_STORE_DOMAIN`, `DAF_NUVEMSHOP_SETUP_KEY` e `DAF_NUVEMSHOP_RPC_KEY` nas variáveis do servidor na Vercel. Use uma chave de configuração aleatória com pelo menos 32 caracteres. Mantenha `DAF_NUVEMSHOP_STOCK_ENABLED=false` nesta etapa.
3. No portal da Nuvemshop, configure `/api/nuvemshop-autorizar` no domínio da implantação como URL de redirecionamento do aplicativo. Abra esse endereço na DAF Gestão e use a chave de configuração para iniciar a autorização. O retorno confirma `read_orders`, `write_products` e o domínio original exato da loja. O token é criptografado no servidor e guardado na tabela privada `daf_nuvemshop_installations`. Remova a chave de configuração da Vercel e faça um novo deploy após concluir a autorização.
4. Cadastre `order/paid` com a URL pública do endpoint `/api/nuvemshop-pedido`. Use um pedido de teste com SKU vinculado e reenvie o evento para confirmar uma baixa única. Confira estoque insuficiente, SKUs ausentes e o painel após a sincronização, antes de ativar em produção.

Esta etapa cobre a baixa de perfume e o histórico técnico da baixa. O preparo, o financeiro, o estorno físico após cancelamentos e a atualização da vitrine da Nuvemshop após vendas no WhatsApp requerem fluxos próprios. Antes de exibir os novos produtos, trate a disponibilidade conjunta dos volumes na Nuvemshop. As variações compartilham os mesmos mililitros no estoque físico.
