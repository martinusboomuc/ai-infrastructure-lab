-- Runs once, when the database's volume is empty. The application is not the server's superuser: it
-- owns one database and nothing else. The password comes from the container's environment, so it is
-- in no file and no command line.
\getenv password POSTGRES_PASSWORD
CREATE ROLE desk LOGIN PASSWORD :'password';
CREATE DATABASE desk OWNER desk;
REVOKE ALL ON DATABASE desk FROM PUBLIC;
-- The superuser cannot sign in over the network any more, only from inside the container.
ALTER ROLE postgres PASSWORD NULL;
