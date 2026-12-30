// Derived from AmeCall v0.1.0, Copyright (c) 黑蘿 アメジスト, MIT License. See NOTICE. Modified for TaniLine.
const str = (name) => ({ name, type: "string" });
const bin = (name) => ({ name, type: "binary" });
const i32 = (name) => ({ name, type: "i32" });
const i64 = (name) => ({ name, type: "i64" });
const bool = (name) => ({ name, type: "bool" });
const listOf = (name, elem) => ({ name, type: "list", elem });
const mapOf = (name, key, value) => ({ name, type: "map", key, value });
const structOf = (name, fields) => ({ name, type: "struct", fields });

export const TalkExceptionSchema = {
  1: i32("code"),
  2: str("reason"),
  3: mapOf("parameterMap", "string", "string"),
};

export const GenericExceptionSchema = {
  1: i32("code"),
  2: str("reason"),
};

export function resultSchema(successDef, exceptionSchema = TalkExceptionSchema) {
  const schema = { 1: structOf("e", exceptionSchema) };
  if (successDef) schema[0] = successDef;
  return schema;
}

export const RetryPolicySchema = {

  1: i64("initialDelayInMillis"),
  2: i64("maxDelayInMillis"),
  3: { name: "multiplier", type: "double" },
  4: { name: "jitterRate", type: "double" },
};

export const TokenV3IssueResultSchema = {
  1: str("accessToken"),
  2: str("refreshToken"),
  3: i64("durationUntilRefreshInSec"),
  4: structOf("refreshApiRetryPolicy", RetryPolicySchema),
  5: str("loginSessionId"),
  6: i64("tokenIssueTimeEpochSec"),
};

export const ProfileSchema = {
  1: str("mid"),
  3: str("userid"),
  10: str("phone"),
  11: str("email"),
  12: str("regionCode"),
  20: str("displayName"),
  21: str("phoneticName"),
  22: str("pictureStatus"),
  23: str("thumbnailUrl"),
  24: str("statusMessage"),
  31: bool("allowSearchByUserid"),
  32: bool("allowSearchByEmail"),
  33: str("picturePath"),
  34: str("musicProfile"),
  35: str("videoProfile"),
  36: mapOf("statusMessageContentMetadata", "string", "string"),
  38: bool("nftProfile"),
  39: i32("pictureSource"),
  40: str("profileId"),
  41: i32("profileType"),
  42: i64("createdTimeMillis"),
};

export const ContactSchema = {
  1: str("mid"),
  2: i64("createdTime"),
  10: i32("type"),
  11: i32("status"),
  21: i32("relation"),
  22: str("displayName"),
  23: str("phoneticName"),
  24: str("pictureStatus"),
  25: str("thumbnailUrl"),
  26: str("statusMessage"),
  27: str("displayNameOverridden"),
  28: i64("favoriteTime"),
  31: bool("capableVoiceCall"),
  32: bool("capableVideoCall"),
  33: bool("capableMyhome"),
  34: bool("capableBuddy"),
  35: i32("attributes"),
  36: i64("settings"),
  37: str("picturePath"),
  38: str("recommendParams"),
  39: i32("friendRequestStatus"),
  40: str("musicProfile"),
  42: str("videoProfile"),
  43: mapOf("statusMessageContentMetadata", "string", "string"),
  45: str("friendRingtone"),
  46: str("friendRingbackTone"),
  47: bool("nftProfile"),
  48: i32("pictureSource"),
  49: str("profileId"),
  50: bool("premiumBlocked"),
  51: bool("hiddenFromList"),
};

const GroupExtraSchema = {
  1: str("creator"),
  2: bool("preventedJoinByTicket"),
  3: str("invitationTicket"),
  4: mapOf("memberMids", "string", "i64"),
  5: mapOf("inviteeMids", "string", "i64"),
  6: bool("addFriendDisabled"),
  7: bool("ticketDisabled"),
  8: bool("autoName"),
  9: bool("penalized"),
};

export const ChatSchema = {
  1: i32("type"),
  2: str("chatMid"),
  3: i64("createdTime"),
  4: bool("notificationDisabled"),
  5: i64("favoriteTimestamp"),
  6: str("chatName"),
  7: str("picturePath"),
  8: structOf("extra", {
    1: structOf("groupExtra", GroupExtraSchema),
    2: structOf("peerExtra", {}),
  }),
};

export const MessageSchema = {

  1: str("from"),
  2: str("to"),
  3: i32("toType"),
  4: str("id"),
  5: i64("createdTime"),
  6: i64("deliveredTime"),
  10: str("text"),
  11: structOf("location", {
    1: str("title"),
    2: str("address"),
    3: { name: "latitude", type: "double" },
    4: { name: "longitude", type: "double" },
    5: str("phone"),
    6: str("categoryId"),
    7: i32("provider"),
    8: structOf("accuracy", {}),
    9: { name: "altitudeMeters", type: "double" },
  }),
  14: bool("hasContent"),
  15: i32("contentType"),
  17: str("contentPreview"),
  18: mapOf("contentMetadata", "string", "string"),
  19: { name: "sessionId", type: "byte" },
  20: listOf("chunks", "binary"),
  21: str("relatedMessageId"),
  22: i32("messageRelationType"),
  23: i32("readCount"),
  24: i32("relatedMessageServiceCode"),
  25: i32("appExtensionType"),
  27: listOf("reactions", structOf("reaction", {})),
  28: i64("updatedTime"),
};

export const OperationSchema = {

  1: i64("revision"),
  2: i64("createdTime"),
  3: i32("type"),
  4: i32("reqSeq"),
  5: str("checksum"),
  6: i32("status"),
  7: str("param1"),
  8: str("param2"),
  9: str("param3"),
  10: structOf("message", MessageSchema),
};

export const CallRouteSchema = {

  1: str("fromToken"),
  2: i32("callFlowType"),
  3: str("voipAddress"),
  4: i32("voipUdpPort"),
  5: i32("voipTcpPort"),
  6: str("fromZone"),
  7: str("toZone"),
  8: bool("fakeCall"),
  9: str("ringbackTone"),
  10: str("toMid"),
  11: str("tunneling"),
  12: str("commParam"),
  13: str("stid"),
  14: str("encFromMid"),
  15: str("encToMid"),
  16: bool("switchableToVideo"),
  17: str("voipAddress6"),
  18: str("w2pGw"),
  19: bool("drCall"),
  20: str("stnpk"),
  21: listOf("capabilities", "string"),
};

const CallHostSchema = {

  1: str("host"),
  2: i32("port"),
  3: str("zone"),
};

export const GroupCallRouteSchema = {

  1: str("token"),
  2: structOf("cscf", CallHostSchema),
  3: structOf("mix", CallHostSchema),
  4: str("hostMid"),
  5: listOf("capabilities", "string"),
  6: i32("proto"),
  7: str("voipAddress"),
  8: i32("voipUdpPort"),
  9: i32("voipTcpPort"),
  10: str("fromZone"),
  11: str("commParam"),
  12: str("polarisAddress"),
  13: i32("polarisUdpPort"),
  14: str("polarisZone"),
  15: str("orionAddress"),
  16: str("voipAddress6"),
  17: str("stnpk"),
};

export const GroupCallSchema = {

  1: bool("online"),
  2: str("chatMid"),
  3: str("hostMid"),
  4: listOf("memberMids", "string"),
  5: i64("started"),
  6: i32("mediaType"),
  7: i32("protocol"),
  8: i32("maxAllowableMembers"),
};

export const QrCreateSessionArgs = { 1: structOf("request", {}) };
export const QrCreateSessionResult = resultSchema(
  structOf("success", { 1: str("authSessionId") }),
  GenericExceptionSchema,
);

export const QrSessionArgs = { 1: structOf("request", { 1: str("authSessionId") }) };

export const QrCreateCodeResult = resultSchema(
  structOf("success", {
    1: str("callbackUrl"),
    2: i32("longPollingMaxCount"),
    3: i32("longPollingIntervalSec"),
    4: bin("nonce"),
  }),
  GenericExceptionSchema,
);

export const QrEmptyResult = resultSchema(structOf("success", {}), GenericExceptionSchema);

export const QrVerifyCertificateArgs = {
  1: structOf("request", {
    1: str("authSessionId"),
    2: str("certificate"),
  }),
};

export const QrCreatePinResult = resultSchema(
  structOf("success", { 1: str("pinCode") }),
  GenericExceptionSchema,
);

export const QrLoginV2ForSecureArgs = {
  1: structOf("request", {
    1: str("authSessionId"),
    2: str("systemName"),
    3: str("modelName"),
    4: bool("autoLoginIsRequired"),
    5: str("nonce"),
  }),
};

export const QrLoginResultSchema = resultSchema(
  structOf("success", {
    1: str("certificate"),
    2: str("accessTokenV2"),
    3: structOf("tokenV3IssueResult", TokenV3IssueResultSchema),
    4: str("mid"),
    9: i64("lastBindTimestamp"),
    10: mapOf("metaData", "string", "string"),
  }),
  GenericExceptionSchema,
);

export const RsaKeySchema = {
  1: str("keynm"),
  2: str("nvalue"),
  3: str("evalue"),
  4: str("sessionKey"),
};

export const GetRsaKeyInfoArgs = { 2: i32("provider") };
export const GetRsaKeyInfoResult = resultSchema(structOf("success", RsaKeySchema));

export const LoginRequestSchema = {
  1: i32("type"),
  2: i32("identityProvider"),
  3: str("identifier"),
  4: str("password"),
  5: bool("keepLoggedIn"),
  6: str("accessLocation"),
  7: str("systemName"),
  8: str("certificate"),
  9: str("verifier"),
  10: bin("secret"),
  11: i32("e2eeVersion"),
  12: str("modelName"),
};

export const LoginResultSchema = {
  1: str("authToken"),
  2: str("certificate"),
  3: str("verifier"),
  4: str("pinCode"),
  5: i32("type"),
  6: i64("lastPrimaryBindTime"),
  7: str("displayMessage"),
  9: structOf("tokenV3IssueResult", TokenV3IssueResultSchema),
  10: str("mid"),
};

export const LoginArgs = { 2: structOf("request", LoginRequestSchema) };
export const LoginResultMessageSchema = resultSchema(structOf("success", LoginResultSchema));

export const ConfirmE2eeLoginArgs = {

  1: str("verifier"),
  2: bin("deviceSecret"),
};
export const ConfirmE2eeLoginResult = resultSchema(str("success"));

export const RefreshArgs = {
  1: structOf("request", { 1: str("refreshToken") }),
};
export const RefreshResult = {
  0: structOf("success", {
    1: str("accessToken"),
    2: i64("durationUntilRefreshInSec"),
    3: structOf("retryPolicy", RetryPolicySchema),
    4: i64("tokenIssueTimeEpochSec"),
    5: str("refreshToken"),
  }),
  1: structOf("accessTokenRefreshException", {
    1: i32("errorCode"),
    2: i64("reasonCode"),
  }),
};

export const SyncReasonArgs = { 1: i32("syncReason") };
export const GetProfileResult = resultSchema(structOf("success", ProfileSchema));
export const GetAllContactIdsResult = resultSchema(listOf("success", "string"));

const TargetProfileDetailSchema = {
  1: i64("snapshotTimeMillis"),
  2: str("profileName"),
  3: str("picturePath"),

  4: structOf("statusMessage", {
    1: str("content"),
    2: mapOf("meta", "string", "string"),
  }),
  5: str("musicProfile"),
  6: str("videoProfile"),
  8: i32("pictureSource"),
  9: str("pictureStatus"),
  10: str("profileId"),
  11: bool("hiddenFromList"),
};

export const GetContactsV3Args = {
  1: structOf("request", {
    1: listOf("targetUsers", structOf("target", { 1: str("targetUserMid") })),
    2: i32("syncReason"),
    3: bool("checkUserStatusStrictly"),
  }),
};

export const GetContactsV3Result = {
  0: structOf("success", {
    1: listOf("responses", structOf("response", {
      1: str("targetUserMid"),
      2: i32("userType"),
      3: structOf("targetProfileDetail", TargetProfileDetailSchema),
    })),
  }),
  1: structOf("be", GenericExceptionSchema),
  2: structOf("ce", GenericExceptionSchema),
  3: structOf("te", TalkExceptionSchema),
  4: structOf("ere", GenericExceptionSchema),
};

export const GetAllChatMidsArgs = {
  1: structOf("request", {
    1: bool("withMemberChats"),
    2: bool("withInvitedChats"),
  }),
  2: i32("syncReason"),
};
export const GetAllChatMidsResult = resultSchema(structOf("success", {
  1: listOf("memberChatMids", "string"),
  2: listOf("invitedChatMids", "string"),
}));

export const GetChatsArgs = {
  1: structOf("request", {
    1: listOf("chatMids", "string"),
    2: bool("withMembers"),
    3: bool("withInvitees"),
  }),
  2: i32("syncReason"),
};
export const GetChatsResult = resultSchema(structOf("success", {
  1: listOf("chats", structOf("chat", ChatSchema)),
}));

export const SendMessageArgs = {

  1: i32("seq"),
  2: structOf("message", MessageSchema),
};
export const SendMessageResult = resultSchema(structOf("success", MessageSchema));

export const SyncArgs = {

  1: structOf("request", {
    1: i64("lastRevision"),
    2: i32("count"),
    3: i64("lastGlobalRevision"),
    4: i64("lastIndividualRevision"),
    5: i32("fullSyncRequestReason"),
    6: mapOf("lastPartialFullSyncs", "i32", "i64"),
  }),
};

const OperationResponseSchema = {
  1: listOf("operations", structOf("operation", OperationSchema)),
  2: bool("hasMoreOps"),

  3: listOf("globalEvents", structOf("event", {})),
  4: listOf("individualEvents", structOf("event", {})),
};

export const SyncResult = resultSchema(structOf("success", {

  1: structOf("operationResponse", OperationResponseSchema),
  2: structOf("fullSyncResponse", {}),
  3: structOf("partialFullSyncResponse", {}),
}));

export const GetLastOpRevisionArgs = {};
export const GetLastOpRevisionResult = resultSchema(i64("success"));

export const AcquireCallRouteArgs = {

  1: str("to"),
  2: i32("callType"),
  3: mapOf("fromEnvInfo", "string", "string"),
};
export const AcquireCallRouteResult = resultSchema(structOf("success", CallRouteSchema));

export const GetGroupCallArgs = {

  1: str("chatMid"),
};
export const GetGroupCallResult = resultSchema(structOf("success", GroupCallSchema));

export const AcquireGroupCallRouteArgs = {

  1: str("chatMid"),
  2: i32("mediaType"),
  3: bool("isInitialHost"),
  4: listOf("capabilities", "string"),
};
export const AcquireGroupCallRouteResult = resultSchema(
  structOf("success", GroupCallRouteSchema),
);

export const E2eeLoginMetadataSchema = {
  1: i32("errorCode"),
  2: i32("keyId"),
  3: bin("publicKey"),
  4: bin("encryptedKeyChain"),
};

export const Lf1ResultSchema = {
  0: structOf("success", {
    1: structOf("metadata", E2eeLoginMetadataSchema),
    2: str("verifier"),
  }),
  1: structOf("metadata", E2eeLoginMetadataSchema),
  2: str("verifier"),
  3: bin("publicKey"),
  4: bin("encryptedKeyChain"),
};
