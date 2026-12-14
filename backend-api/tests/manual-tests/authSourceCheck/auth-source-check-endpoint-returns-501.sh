#!/usr/bin/env bash
set -eu

usage() {
  echo "Usage: $0 -s <sub> -t <stack-prefix> -e <env> [-h for help]"
}

if [[ $# -ne 6 ]]; then
    usage
    exit 1
fi

# Parse command-line options
opt_sub=''
opt_stack=''
opt_env=''

while getopts ":s:t:e:" opt; do
  case $opt in
    s) opt_sub=$OPTARG ;;
    t) opt_stack=$OPTARG ;;
    e) opt_env=$OPTARG ;;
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

echo "Auth Source Check - Endpoint manual tests."
echo "--"
echo "HTTP POST /async/authSourceCheck should:"
echo "- Given a valid, well-formed request body:"
echo "  1. return status 501"
echo "  2. return body containing 'Not Implemented'"

BACKEND_STACK_NAME="${opt_stack}-async-backend"
SUBJECT="${opt_sub}"
ENV="${opt_env}"

# We only want to retrieve sessions created in the last hour.
BC="/usr/bin/bc"
DATE="/bin/date"

NOW_EPOCH_SEC="$($DATE +%s)"
BC_EXPR="${NOW_EPOCH_SEC} - 60*60"
MIN_CREATED_AT_SEC=$(echo "${BC_EXPR}" | $BC)
MIN_CREATED_AT_DATE=$($DATE -r "${MIN_CREATED_AT_SEC}")

echo
echo "Retrieving DynamoDB session record for sub '${SUBJECT}'"
echo " - filter to only those created since ${MIN_CREATED_AT_DATE}"
echo

AWS=$(which aws)
echo "Using 'aws' command at: $AWS"

${AWS} dynamodb query \
  --region eu-west-2 \
  --table-name "${BACKEND_STACK_NAME}-sessions-table-${ENV}" \
  --index-name subjectIdentifier-createdAt-index-v2 \
  --key-condition-expression "subjectIdentifier = :sub AND createdAt > :createdAt" \
  --filter-expression "sessionState = :state" \
  --projection-expression "sessionId" \
  --expression-attribute-values "{\":sub\":{\"S\":\"${SUBJECT}\"}, \":createdAt\": {\"N\": \"${MIN_CREATED_AT_SEC}\"}, \":state\": {\"S\": \"ASYNC_AUTH_SESSION_CREATED\"}}" \
  --no-scan-index-forward \
  --page-size 1 \
  > aws.out

JQ=$(which jq)
echo "Using 'jq' command at: $JQ"

CAT="/bin/cat"
CUT="/usr/bin/cut"

SESSION_ID=$($CAT aws.out | $JQ '.Items[0] | .sessionId.S' | $CUT -d\" -f2)

echo
echo "Found session with ID ${SESSION_ID}"
echo
echo "Running test against ${BACKEND_STACK_NAME} in ${ENV}"

SESSIONS_SUFFIX=

if [[ "$ENV" == "dev" ]]
then
  SESSIONS_SUFFIX="-${BACKEND_STACK_NAME}"
fi

SESSIONS_API="https://sessions${SESSIONS_SUFFIX}.review-b-async.${ENV}.account.gov.uk"

CURL="/usr/bin/curl"
EGREP="/usr/bin/grep -E"

LOGFILE_PREFIX="POST_async_authSourceCheck"
LOGFILE_SUFFIX="$(date -Iseconds)"

LOGFILE=$(mktemp "${LOGFILE_PREFIX}"_"${LOGFILE_SUFFIX}".out)

echo "Logging to ${LOGFILE}"
echo

# 1. call POST /async/biometricToken

BT_ENDPOINT_URL="${SESSIONS_API}/async/biometricToken"
REQUEST_BODY="{\"sessionId\": \"${SESSION_ID}\", \"documentType\": \"UK_DRIVING_LICENCE\"}"

CURL_BT_COMMAND="$CURL -iX POST $BT_ENDPOINT_URL -H 'Content-Type: application/json' --data-raw '$REQUEST_BODY'"
echo "Executing: ${CURL_BT_COMMAND}"

if ! $CURL -iX POST $BT_ENDPOINT_URL -H 'Content-Type: application/json' --data-raw "$REQUEST_BODY" > $LOGFILE 2>&1
then
  echo "Failed to curl ${BT_ENDPOINT_URL}"
  exit 4
fi

# 2. call POST /async/authSourceCheck

ASC_ENDPOINT_URL="${SESSIONS_API}/async/authSourceCheck"

INPUT_FILE=$(mktemp "${LOGFILE_PREFIX}"_"${LOGFILE_SUFFIX}".in)

$CAT <<- EOF >> $INPUT_FILE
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

CURL_ASC_COMMAND="$CURL -iX POST $ASC_ENDPOINT_URL -H 'Content-Type: application/json' -d @$INPUT_FILE"
echo "Executing: ${CURL_ASC_COMMAND}"
echo

if ! $CURL -iX POST $ASC_ENDPOINT_URL -H 'Content-Type: application/json' -d @$INPUT_FILE > $LOGFILE 2>&1
then
  echo "Failed to curl ${ASC_ENDPOINT_URL}"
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
