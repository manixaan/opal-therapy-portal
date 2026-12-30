-- 139 — Five more broad areas for referral contacts: Albany, South West,
-- Goldfields, Mid West and Pilbara. The allowed lists only grow, so every row
-- already saved stays valid and none is changed.
ALTER TABLE referral_profiles DROP CONSTRAINT IF EXISTS referral_profiles_office_ck;
ALTER TABLE referral_profiles ADD CONSTRAINT referral_profiles_office_ck CHECK (office_regions <@ ARRAY[
    'north_of_river', 'south_of_river', 'central_perth', 'kununurra', 'halls_creek',
    'derby', 'broome', 'fitzroy_crossing', 'wheatbelt', 'peel',
    'albany', 'south_west', 'goldfields', 'mid_west', 'pilbara']::TEXT[]);
ALTER TABLE referral_profiles DROP CONSTRAINT IF EXISTS referral_profiles_coverage_ck;
ALTER TABLE referral_profiles ADD CONSTRAINT referral_profiles_coverage_ck CHECK (coverage_regions <@ ARRAY[
    'north_of_river', 'south_of_river', 'central_perth', 'kununurra', 'halls_creek',
    'derby', 'broome', 'fitzroy_crossing', 'wheatbelt', 'peel',
    'albany', 'south_west', 'goldfields', 'mid_west', 'pilbara']::TEXT[]);
ALTER TABLE referral_locality_regions DROP CONSTRAINT IF EXISTS referral_locality_regions_region_check;
ALTER TABLE referral_locality_regions ADD CONSTRAINT referral_locality_regions_region_check CHECK (region IN (
    'north_of_river', 'south_of_river', 'central_perth', 'kununurra', 'halls_creek',
    'derby', 'broome', 'fitzroy_crossing', 'wheatbelt', 'peel',
    'albany', 'south_west', 'goldfields', 'mid_west', 'pilbara'));
