#!/usr/bin/env bash
set -eu

usage() {
  echo "Usage: $0 -s <sub> -t <stack-prefix> [-h for help]"
}

if [[ $# -ne 4 ]]; then
    usage
    exit 1
fi

# Parse command-line options
opt_sub=''
opt_stack=''

while getopts ":s:t:" opt; do
  case $opt in
    s)
      opt_sub=$OPTARG
      ;;
    t)
      opt_stack=$OPTARG
      ;;
    :)
      echo "Error: option -$OPTARG requires an argument"
      usage
      exit 1
      ;;
    \?)
      echo "Error: invalid option $OPTARG"
      exit 1
      ;;
   esac
done

printf 'Option -sub: %s\n' "$opt_sub"
printf 'Option -stack: %s\n' "$opt_stack"


echo "Auth Source Check - Endpoint manual tests."
echo "--"
echo "HTTP POST /async/authSourceCheck should:"
echo "- Given a valid, well-formed request body:"
echo "  1. return status 501"
echo "  2. return body containing 'Not Implemented'"

BACKEND_STACK_NAME="${opt_stack}-async-backend"
SUBJECT="${opt_sub}"


# Notes
# -----
# 1. must use `aws dynamodb` to look up sessionId given sub
# Example command:
# aws dynamodb query --table-name phad-async-backend-sessions-table-dev --key-condition-expression "sessionId = :sessionId" --expression-attribute-values '{":sessionId": {"S": "c4097d98-0ec3-4945-ae69-4354a7607e7e"}}'
# 2. must extract sessionId from the JSON result.  Use jq to do this.
# Example jq:
# cat session.json | jq '.Items[] | select(.subjectIdentifier.S == "2c0d0597-d373-42f7-8dda-b09f49ed6249") | .sessionId.S'

echo
echo "Retrieving DynamoDB session record for sub '${SUBJECT}'"

AWS=$(which aws)
echo $AWS

exit 1

cat <<-EOF > $AWS_COMMAND
${AWS} dynamodb query --table-name ${BACKEND_STACK_NAME}-sessions-table-dev \
    --key-condition-expression "sessionId = :sessionId" \
    --expression-attribute-values '{":sessionId": {"S": "c4097d98-0ec3-4945-ae69-4354a7607e7e"}}'
EOF

# Isuse

echo
echo "Running test against ${BACKEND_STACK_NAME}"

SESSIONS_API="https://sessions-${BACKEND_STACK_NAME}.review-b-async.dev.account.gov.uk"
ENDPOINT_URL="${SESSIONS_API}/async/authSourceCheck"

CURL="/usr/bin/curl"
EGREP="/usr/bin/grep -E"
CAT="/bin/cat"

LOGFILE_PREFIX="POST_async_authSourceCheck"
LOGFILE_SUFFIX="$(date -Iseconds)"

LOGFILE=$(mktemp "${LOGFILE_PREFIX}"_"${LOGFILE_SUFFIX}".out)

echo "Logging to ${LOGFILE}"
echo

INPUT_FILE=$(mktemp "${LOGFILE_PREFIX}"_"${LOGFILE_SUFFIX}".in)

cat <<- EOF > $INPUT_FILE
{
  "sessionId": "${SESSION_ID}",
  "userSurname": "DECERQUEIRA",
  "userForenames": ["KENNETH"],
  "userDateOfBirth": "1965-07-08",
  "validFrom": "2018-01-01",
  "validUntil": "2027-12-31",
  "issuingAuthority": "DVLA",
  "licenceNumber": "DECER607085K912305",
  "postcode": "BA2 5AA"
}
EOF

CURL_COMMAND="$CURL -iX POST $ENDPOINT_URL -H 'Content-Type: application/json' -d @$INPUT_FILE"
echo "Executing: ${CURL_COMMAND}"
echo

if ! $CURL -iX POST $ENDPOINT_URL -H 'Content-Type: application/json' -d @$INPUT_FILE > $LOGFILE 2>&1
then
  echo "Failed to curl ${ENDPOINT_URL}"
  exit 3
fi

if $CAT "$LOGFILE" | $EGREP "HTTP/.* 501" > /dev/null
then
  echo "HTTP status code 501 - PASS"
else
  echo "HTTP status code 501 - FAIL"
  exit 1
fi

if $CAT "$LOGFILE" | $EGREP "Not Implemented" > /dev/null
then
  echo "Result body contains 'Not Implemented' - PASS"
else
  echo "Result body contains 'Not Implemented' - FAIL"
  exit 2
fi
