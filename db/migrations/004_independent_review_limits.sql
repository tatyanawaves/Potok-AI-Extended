BEGIN;

-- Storage limits that hold whichever Worker calls the RPC. The Worker's own
-- limiter covers request frequency. Raises 54000, answered as limit_reached.
CREATE FUNCTION independent_review.limit_reviews() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- One organizer's creations queue here, so parallel requests cannot slip past.
  PERFORM pg_advisory_xact_lock(hashtextextended('review-limit:' || NEW.organizer, 0));
  IF (SELECT count(*) FROM independent_review.reviews
      WHERE organizer = NEW.organizer AND created_at > now() - interval '1 day') >= 20 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'Daily review limit';
  END IF;
  RETURN NEW;
END $$;

-- Comments only: reveal, revoke and archive must always stay possible.
CREATE FUNCTION independent_review.limit_comments() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (SELECT count(*) FROM independent_review.events
      WHERE review_id = NEW.review_id AND kind = 'discuss') >= 200 THEN
    RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'Comment limit';
  END IF;
  RETURN NEW;
END $$;

CREATE INDEX ON independent_review.reviews (organizer, created_at);
CREATE TRIGGER limit_reviews BEFORE INSERT ON independent_review.reviews
FOR EACH ROW EXECUTE FUNCTION independent_review.limit_reviews();
CREATE TRIGGER limit_comments BEFORE INSERT ON independent_review.events
FOR EACH ROW WHEN (NEW.kind = 'discuss') EXECUTE FUNCTION independent_review.limit_comments();

REVOKE EXECUTE ON FUNCTION independent_review.limit_reviews(), independent_review.limit_comments() FROM PUBLIC;
COMMIT;
