-- What friends bring. claimed_by is one column, so an item can only ever have one person.
CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE, -- lowercase name, so "Mulled wine" and "mulled wine" are one item
  claimed_by TEXT,               -- rsvps.guest_id
  added_by TEXT                  -- rsvps.guest_id, empty for the starter list
);

-- Starter list. These are guesses: change them before the first deploy.
INSERT INTO items (name, name_key) VALUES
  ('Starter', 'starter'),
  ('Main dish', 'main dish'),
  ('Vegetarian main', 'vegetarian main'),
  ('Potatoes', 'potatoes'),
  ('Vegetables or salad', 'vegetables or salad'),
  ('Bread', 'bread'),
  ('Dessert', 'dessert'),
  ('Cheese', 'cheese'),
  ('Wine', 'wine'),
  ('Soft drinks', 'soft drinks');
