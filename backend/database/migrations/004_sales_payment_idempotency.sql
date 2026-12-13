-- Persist request identity so retries cannot create a second payment.
ALTER TABLE public.pago
  ADD COLUMN IF NOT EXISTS idempotency_key UUID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_pago_idempotency_key
  ON public.pago (idempotency_key)
  WHERE idempotency_key IS NOT NULL;
