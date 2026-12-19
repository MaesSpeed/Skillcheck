CREATE OR REPLACE FUNCTION public.is_group_room_member(p_room_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.group_room_players gp
    WHERE gp.room_id = p_room_id
      AND gp.user_id = auth.uid()
      AND gp.left_at IS NULL
  );
$$;

REVOKE ALL ON FUNCTION public.is_group_room_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_group_room_member(uuid) TO authenticated;

DROP POLICY IF EXISTS group_rooms_select_member ON public.group_rooms;
CREATE POLICY group_rooms_select_member
  ON public.group_rooms
  FOR SELECT
  TO authenticated
  USING (public.is_group_room_member(id));

DROP POLICY IF EXISTS group_room_players_select_member ON public.group_room_players;
CREATE POLICY group_room_players_select_member
  ON public.group_room_players
  FOR SELECT
  TO authenticated
  USING (public.is_group_room_member(room_id));