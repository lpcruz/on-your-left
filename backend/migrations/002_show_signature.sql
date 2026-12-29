-- "Signed by Project Pahina" line in the description (profile toggle).
-- Accounts that already exist get it off; the default flips to on for accounts created from now on.
ALTER TABLE users ADD COLUMN IF NOT EXISTS show_signature BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ALTER COLUMN show_signature SET DEFAULT true;
