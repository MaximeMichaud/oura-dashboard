FROM postgres:18-alpine AS previous
FROM postgres:19-alpine

# Relocatable server binaries, extension libraries and catalog files for pg_upgrade.
COPY --from=previous /usr/local/ /opt/pg18/
COPY init.sql /upgrade/init.sql
COPY upgrade/upgrade.sh /upgrade/upgrade.sh
ENTRYPOINT ["bash", "/upgrade/upgrade.sh"]
