LOCK TABLE public.events, public.performance_slots, public.gig_applications, public.confirmed_bookings IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF to_regprocedure('harmonise_test.assert_cancellable(uuid,uuid)') IS NOT NULL
    AND to_regprocedure('harmonise_test.install_invitation_provenance()') IS NULL THEN
    RAISE EXCEPTION 'Controlled-test provenance and cleanup must be migrated before separating invitations.';
  END IF;
END;
$$;

ALTER TABLE public.gig_applications ADD CONSTRAINT gig_applications_id_event_key UNIQUE (id, event_id);

CREATE TABLE public.gig_invitations (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  slot_id uuid NOT NULL,
  offered_terms jsonb NOT NULL,
  FOREIGN KEY (id, event_id) REFERENCES public.gig_applications (id, event_id),
  FOREIGN KEY (slot_id, event_id) REFERENCES public.performance_slots (id, event_id),
  CHECK (jsonb_typeof(offered_terms) = 'object'),
  CHECK ((CASE WHEN offered_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
    THEN offered_terms->>'basis' IN ('gross', 'net') ELSE true END) IS TRUE)
);

INSERT INTO public.gig_invitations (id, event_id, slot_id, offered_terms)
  SELECT id, event_id, slot_id, offered_terms FROM public.gig_applications WHERE slot_id IS NOT NULL;

CREATE FUNCTION public.protect_gig_invitation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Invitation details cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER protect_gig_invitation
  BEFORE UPDATE ON public.gig_invitations
  FOR EACH ROW EXECUTE FUNCTION public.protect_gig_invitation();

DROP TRIGGER IF EXISTS require_door_split_basis ON public.gig_applications;
ALTER TABLE public.gig_applications
  DROP CONSTRAINT gig_applications_state_valid,
  DROP CONSTRAINT gig_applications_percentage_basis_valid,
  DROP COLUMN slot_id,
  DROP COLUMN offered_terms;
ALTER TABLE public.gig_applications ADD CONSTRAINT gig_applications_state_valid CHECK (
  (CASE WHEN status = 'cancelled' THEN
    status_before_cancellation IN ('pending', 'invited', 'accepted')
  ELSE status_before_cancellation IS NULL END) IS TRUE
  AND CASE CASE WHEN status = 'cancelled' THEN status_before_cancellation ELSE status END
    WHEN 'pending' THEN invited_at IS NULL AND responded_at IS NULL
    WHEN 'invited' THEN invited_at IS NOT NULL AND responded_at IS NULL
    WHEN 'accepted' THEN invited_at IS NOT NULL AND responded_at IS NOT NULL
    WHEN 'declined' THEN responded_at IS NOT NULL
    ELSE false
  END
);

CREATE FUNCTION public.check_application_invitation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  application_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  app public.gig_applications%ROWTYPE;
  has_invitation boolean;
BEGIN
  SELECT * INTO app FROM public.gig_applications WHERE id = application_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT EXISTS (SELECT 1 FROM public.gig_invitations WHERE id = application_id) INTO has_invitation;
  IF has_invitation IS DISTINCT FROM (app.invited_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Application and invitation state do not match.';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER application_invitation_state
  AFTER INSERT OR UPDATE ON public.gig_applications DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_application_invitation();
CREATE CONSTRAINT TRIGGER invitation_application_state
  AFTER INSERT OR UPDATE OR DELETE ON public.gig_invitations DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.check_application_invitation();

CREATE OR REPLACE FUNCTION public.protect_offered_terms()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.financial_terms IS DISTINCT FROM OLD.financial_terms AND EXISTS (
    SELECT 1 FROM public.gig_invitations i JOIN public.gig_applications a ON a.id = i.id
    WHERE i.slot_id = OLD.id AND a.status IN ('invited', 'accepted')
  ) THEN RAISE EXCEPTION 'Financial terms cannot change while an invitation is active.'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.require_door_split_basis()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  field_name text := TG_ARGV[0];
  new_terms jsonb := to_jsonb(NEW)->field_name;
  old_terms jsonb;
BEGIN
  IF new_terms->>'type' IS DISTINCT FROM 'door_split'
    OR new_terms->>'basis' IN ('gross', 'net')
  THEN RETURN NEW; END IF;
  IF new_terms ? 'basis' THEN RAISE EXCEPTION 'Choose gross or net for the door split.'; END IF;
  IF TG_OP = 'UPDATE' THEN
    old_terms := to_jsonb(OLD)->field_name;
    IF new_terms = old_terms THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'confirmed_bookings' AND TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM public.gig_applications a JOIN public.gig_invitations i ON i.id = a.id
      WHERE a.id = NEW.application_id AND a.event_id = NEW.event_id
        AND a.band_id = NEW.band_id AND i.slot_id = NEW.slot_id
        AND a.status = 'invited' AND i.offered_terms = new_terms
    ) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Choose gross or net for the door split.';
END;
$$;
CREATE TRIGGER require_door_split_basis
  BEFORE INSERT OR UPDATE OF offered_terms ON public.gig_invitations
  FOR EACH ROW EXECUTE FUNCTION public.require_door_split_basis('offered_terms');

CREATE OR REPLACE FUNCTION public.apply_to_event(
  application_id uuid, requested_event_id uuid, application_message text, hasura_session json
) RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.band_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'Only bands can apply for gigs.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR selected_event.status <> 'open' THEN RAISE EXCEPTION 'This gig is not available.'; END IF;
  IF EXISTS (SELECT 1 FROM public.gig_applications WHERE event_id = requested_event_id AND band_id = actor) THEN
    RAISE EXCEPTION 'You have already applied for this gig.';
  END IF;
  RETURN QUERY INSERT INTO public.gig_applications
    (id, event_id, band_id, band_name, message, status)
    SELECT application_id, requested_event_id, actor, account.name,
      trim(COALESCE(application_message, '')), 'pending'
    FROM public.user_accounts account WHERE account.id = actor RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.invite_to_slot(
  requested_application_id uuid, requested_slot_id uuid, requested_terms jsonb, hasura_session json
) RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
  valid_terms boolean;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots WHERE id = requested_slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id FOR UPDATE;
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_event.promoter_id
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'This application does not belong to your events.'; END IF;
  IF selected_application.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending applications can receive an invitation.';
  END IF;
  IF selected_event.status <> 'open' OR selected_slot.id IS NULL
    OR selected_slot.event_id <> selected_event.id OR selected_slot.status <> 'available'
  THEN RAISE EXCEPTION 'This performance slot is not available.'; END IF;
  IF EXISTS (SELECT 1 FROM public.gig_invitations i JOIN public.gig_applications a ON a.id = i.id
    WHERE i.slot_id = selected_slot.id AND a.status IN ('invited', 'accepted'))
  THEN RAISE EXCEPTION 'An invitation is already pending for this slot.'; END IF;
  valid_terms := CASE requested_terms->>'type'
    WHEN 'fixed_fee' THEN CASE WHEN jsonb_typeof(requested_terms->'amountPence') = 'number'
      THEN (requested_terms->>'amountPence')::numeric >= 0 ELSE false END
    WHEN 'percentage_ticket_revenue' THEN CASE WHEN jsonb_typeof(requested_terms->'percentage') = 'number'
      THEN (requested_terms->>'percentage')::numeric BETWEEN 0 AND 100
        AND requested_terms->>'basis' IN ('gross', 'net') ELSE false END
    WHEN 'guaranteed_minimum_plus_percentage' THEN CASE WHEN
      jsonb_typeof(requested_terms->'minimumPence') = 'number'
      AND jsonb_typeof(requested_terms->'percentage') = 'number'
      THEN (requested_terms->>'minimumPence')::numeric >= 0
        AND (requested_terms->>'percentage')::numeric BETWEEN 0 AND 100
        AND requested_terms->>'basis' IN ('gross', 'net') ELSE false END
    WHEN 'door_split' THEN CASE WHEN jsonb_typeof(requested_terms->'bandPercentage') = 'number'
      THEN (requested_terms->>'bandPercentage')::numeric BETWEEN 0 AND 100
        AND requested_terms->>'basis' IN ('gross', 'net') ELSE false END
    WHEN 'no_guarantee' THEN true
    ELSE false END;
  IF valid_terms IS DISTINCT FROM true THEN RAISE EXCEPTION 'Enter valid invitation terms.'; END IF;
  INSERT INTO public.gig_invitations (id, event_id, slot_id, offered_terms)
    VALUES (selected_application.id, selected_event.id, selected_slot.id, requested_terms);
  RETURN QUERY UPDATE public.gig_applications SET status = 'invited', invited_at = now()
    WHERE id = requested_application_id RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_invitation(
  requested_application_id uuid, decision text, hasura_session json
) RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_invitation public.gig_invitations%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_invitation FROM public.gig_invitations WHERE id = requested_application_id;
  SELECT * INTO selected_slot FROM public.performance_slots WHERE id = selected_invitation.slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id FOR UPDATE;
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_application.band_id
    OR NOT EXISTS (SELECT 1 FROM public.band_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'This invitation does not belong to your band.'; END IF;
  IF decision IS NULL OR decision NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Choose to accept or decline the invitation.';
  END IF;
  IF selected_event.status = 'cancelled' THEN RAISE EXCEPTION 'This event is no longer open.'; END IF;
  IF selected_application.status <> 'invited' OR selected_invitation.id IS NULL THEN
    RAISE EXCEPTION 'This invitation is no longer active.';
  END IF;
  IF decision = 'accept' THEN
    IF selected_event.status <> 'open' OR selected_slot.status <> 'available'
    THEN RAISE EXCEPTION 'This performance slot is not available.'; END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'confirmed_bookings' AND column_name = 'slot_title') THEN
      EXECUTE 'INSERT INTO public.confirmed_bookings
        (application_id, event_id, event_title, slot_id, slot_title, promoter_id, band_id, band_name, starts_at, financial_terms)
        SELECT $1, $2, $3, $4, ''Performance slot'', $5, $6, account.name, $7, $8
        FROM public.user_accounts account WHERE account.id = $6'
      USING selected_application.id, selected_event.id, selected_event.title, selected_slot.id,
        selected_event.promoter_id, actor, selected_event.starts_at, selected_invitation.offered_terms;
    ELSE
      INSERT INTO public.confirmed_bookings
        (application_id, event_id, event_title, slot_id, promoter_id, band_id, band_name, starts_at, financial_terms)
        SELECT selected_application.id, selected_event.id, selected_event.title, selected_slot.id,
          selected_event.promoter_id, actor, account.name, selected_event.starts_at, selected_invitation.offered_terms
        FROM public.user_accounts account WHERE account.id = actor;
    END IF;
    UPDATE public.performance_slots SET status = 'filled' WHERE id = selected_slot.id;
  END IF;
  RETURN QUERY UPDATE public.gig_applications
    SET status = CASE WHEN decision = 'accept' THEN 'accepted' ELSE 'declined' END, responded_at = now()
    WHERE id = requested_application_id RETURNING *;
END;
$$;

DO $$
BEGIN
  IF to_regprocedure('harmonise_test.install_invitation_provenance()') IS NOT NULL THEN
    PERFORM harmonise_test.install_invitation_provenance();
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.test_apply_to_slot(uuid, uuid, text, json);
DROP FUNCTION IF EXISTS public.test_invite_application(uuid, json);
DROP FUNCTION IF EXISTS public.apply_to_slot(uuid, uuid, text, json);
DROP FUNCTION IF EXISTS public.invite_application(uuid, json);
