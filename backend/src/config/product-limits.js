const defaults = {
  PRODUCT_CODE_MIN: 1,
  PRODUCT_CODE_MAX: 20,
  PRODUCT_NAME_MIN: 2,
  PRODUCT_NAME_MAX: 100,
  PRODUCT_DESCRIPTION_MAX: 255,
  PRODUCT_LOCATION_MAX: 50,
};

export function getProductLimits(source = process.env) {
  const parsed = {};
  for (const [name, fallback] of Object.entries(defaults)) {
    const raw = source[name] ?? fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`${name} debe ser un entero positivo.`);
    }
    parsed[name] = value;
  }

  if (parsed.PRODUCT_CODE_MIN > parsed.PRODUCT_CODE_MAX) {
    throw new Error('PRODUCT_CODE_MIN no puede ser mayor que PRODUCT_CODE_MAX.');
  }
  if (parsed.PRODUCT_NAME_MIN > parsed.PRODUCT_NAME_MAX) {
    throw new Error('PRODUCT_NAME_MIN no puede ser mayor que PRODUCT_NAME_MAX.');
  }

  return {
    code: { min: parsed.PRODUCT_CODE_MIN, max: parsed.PRODUCT_CODE_MAX },
    name: { min: parsed.PRODUCT_NAME_MIN, max: parsed.PRODUCT_NAME_MAX },
    descriptionMax: parsed.PRODUCT_DESCRIPTION_MAX,
    locationMax: parsed.PRODUCT_LOCATION_MAX,
  };
}

export function assertProductLimits(source = process.env) {
  return getProductLimits(source);
}
