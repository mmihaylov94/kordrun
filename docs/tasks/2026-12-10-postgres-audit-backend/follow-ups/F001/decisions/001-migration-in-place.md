# F001 decision 001: edit migration 0001 in place for the slug constraint

0001_audit_store.sql is part of unmerged PR #19. It was applied only to throwaway test clusters and never to the
provisioned kordrun database; the pilot has not run. A follow-up migration 0002 that drops the constraint would leave
every future installation carrying a constraint that is created and then dropped, for no compatibility gain. The service
refuses schema drift, so any throwaway database migrated with the old 0001 must be recreated. That has no effect
outside tests. The template checksum in the schema test and docs changes accordingly.
