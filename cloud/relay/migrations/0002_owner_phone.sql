-- Which phone is the shop's main phone now. Only added to: rooms made before this keep working, with nothing set.
ALTER TABLE rooms ADD COLUMN holder TEXT;                      -- a random number of the phone that may act as the owner; NULL = not set yet
ALTER TABLE rooms ADD COLUMN gen INTEGER NOT NULL DEFAULT 1;   -- goes up by one each time the shop moves to another phone
ALTER TABLE rooms ADD COLUMN claim TEXT;                       -- public key made from the owner's recovery code; the code itself never comes here
ALTER TABLE rooms ADD COLUMN base INTEGER;                     -- how many entries the shop had when it moved, so the old phone knows what to hand over
CREATE UNIQUE INDEX rooms_claim ON rooms (claim) WHERE claim IS NOT NULL;
