-- Qual valor usar em cada fatura: o que o SISTEMA somou (padrão) ou o que o BANCO cobrou.
CREATE TABLE IF NOT EXISTS faturas_escolha (
  cartao_id INTEGER NOT NULL REFERENCES cartoes (id),
  mes TEXT NOT NULL,              -- mês em que a fatura fecha (competência)
  usar TEXT NOT NULL CHECK (usar IN ('sistema', 'banco')),
  PRIMARY KEY (cartao_id, mes)
);
-- faturas já informadas até aqui continuam valendo pelo valor do banco
INSERT OR IGNORE INTO faturas_escolha (cartao_id, mes, usar)
  SELECT DISTINCT cartao_id, competencia, 'banco' FROM lancamentos
  WHERE categoria = 'Cartão de crédito' AND cartao_id IS NOT NULL AND competencia IS NOT NULL;
