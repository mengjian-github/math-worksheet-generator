-- Contact messages carry the page they were sent from and the payload JSON
-- the form submitted, so the owner's inbox shows full context per message.
ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT;
ALTER TABLE shipsite_contact_messages ADD COLUMN payload TEXT;
