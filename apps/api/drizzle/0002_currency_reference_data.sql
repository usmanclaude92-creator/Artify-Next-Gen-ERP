-- ISO 4217 currencies the product supports, with their minor-unit decimals (OMR, BHD, KWD and JOD use 3).
INSERT INTO currencies (code, name, minor_units) VALUES
  ('OMR', 'Omani Rial', 3),
  ('BHD', 'Bahraini Dinar', 3),
  ('KWD', 'Kuwaiti Dinar', 3),
  ('JOD', 'Jordanian Dinar', 3),
  ('AED', 'UAE Dirham', 2),
  ('SAR', 'Saudi Riyal', 2),
  ('QAR', 'Qatari Riyal', 2),
  ('USD', 'US Dollar', 2),
  ('EUR', 'Euro', 2),
  ('GBP', 'Pound Sterling', 2),
  ('INR', 'Indian Rupee', 2),
  ('EGP', 'Egyptian Pound', 2),
  ('JPY', 'Japanese Yen', 0)
ON CONFLICT (code) DO NOTHING;
