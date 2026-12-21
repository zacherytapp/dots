# Where agy was signed in over SSH, its login is a file in ~/.gemini. Local terminals
# look in the OS keyring instead and seem signed out, so point agy at the file.
# Machines signed in through the keyring have no such file and keep using it.
() {
  (( $# )) && export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1
} ~/.gemini/antigravity-cli/antigravity-oauth-token*(N)
