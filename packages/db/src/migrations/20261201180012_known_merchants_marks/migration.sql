-- The categories the well-known merchants go in (#196; docs/data-model.md, v0.3, "Well-known
-- merchants"), marked for every user who exists already, only where it is sure, as
-- `*_category_operation_marks` marks the operations': each child of the default set the list names,
-- found under its parent by the names the set gives them in English or French (#195 renames
-- untouched defaults into the user's language), neither archived, and marked only when exactly one
-- category of the user's matches. A category the user renamed, moved or archived is left unmarked;
-- so is a user with two candidates. A unit test keeps this list equal to the code's. Once marked,
-- nothing finds the category by its name again. Categories force row-level security on their owner
-- too: each user is set in turn. A user with a category of that preset already is left as they are,
-- so it does nothing the second time.
DO $$
DECLARE
  each_user text;
BEGIN
  FOR each_user IN SELECT id FROM auth_user ORDER BY id LOOP
    PERFORM set_config('gousset.user_id', each_user, true);

    WITH marks (preset, parents, names) AS (
      VALUES
        ('energy', ARRAY['Housing', 'Logement'], ARRAY['Energy', 'Énergie']),
        ('supermarket', ARRAY['Groceries', 'Courses'], ARRAY['Supermarket', 'Supermarché']),
        ('fuel', ARRAY['Transport', 'Transports'], ARRAY['Fuel', 'Carburant']),
        ('public-transport', ARRAY['Transport', 'Transports'], ARRAY['Public transport', 'Transports en commun']),
        ('car-maintenance', ARRAY['Transport', 'Transports'], ARRAY['Car maintenance', 'Entretien du véhicule']),
        ('parking-tolls', ARRAY['Transport', 'Transports'], ARRAY['Parking and tolls', 'Parking et péages']),
        ('takeaway', ARRAY['Eating out', 'Sorties au restaurant'], ARRAY['Takeaway', 'Plats à emporter']),
        ('sport', ARRAY['Leisure', 'Loisirs'], ARRAY['Sport', 'Sport']),
        ('culture', ARRAY['Leisure', 'Loisirs'], ARRAY['Culture', 'Culture']),
        ('travel', ARRAY['Leisure', 'Loisirs'], ARRAY['Travel', 'Voyages']),
        ('clothing', ARRAY['Shopping', 'Achats'], ARRAY['Clothing', 'Vêtements']),
        ('electronics', ARRAY['Shopping', 'Achats'], ARRAY['Electronics', 'Électronique']),
        ('home-garden', ARRAY['Shopping', 'Achats'], ARRAY['Home and garden', 'Maison et jardin']),
        ('phone-internet', ARRAY['Subscriptions', 'Abonnements'], ARRAY['Phone and internet', 'Téléphone et internet']),
        ('streaming', ARRAY['Subscriptions', 'Abonnements'], ARRAY['Streaming', 'Streaming'])
    ), found AS (
      SELECT m.preset, c.id, count(*) OVER (PARTITION BY m.preset) AS candidates
      FROM marks m
      JOIN category c ON c.user_id = each_user AND c.kind = 'expense'
        AND c.name = ANY (m.names) AND c.archived_at IS NULL
      JOIN category p ON p.id = c.parent_id AND p.parent_id IS NULL
        AND p.name = ANY (m.parents) AND p.archived_at IS NULL
    )
    UPDATE category c SET preset = f.preset
    FROM found f
    WHERE c.id = f.id AND f.candidates = 1
      AND NOT EXISTS (
        SELECT 1 FROM category o WHERE o.user_id = each_user AND o.preset = f.preset
      );
  END LOOP;

  PERFORM set_config('gousset.user_id', '', true);
END
$$;
