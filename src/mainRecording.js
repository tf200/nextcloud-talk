/**
 * SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
 * SPDX-FileCopyrightText: 2023 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { getCSPNonce } from '@nextcloud/auth'
import { t } from '@nextcloud/l10n'
import { generateFilePath } from '@nextcloud/router'
import { createApp, reactive } from 'vue'
import RecordingApp from './RecordingApp.vue'
import { createTalkRouter } from './router/router.ts'
import store from './store/index.js'
import pinia from './stores/pinia.ts'
import { useTokenStore } from './stores/token.ts'
import { NextcloudGlobalsVuePlugin } from './utils/NextcloudGlobalsVuePlugin.js'
import {
	callParticipantCollection,
	signalingGetSettingsForRecording,
	signalingJoinCallForRecording,
	signalingKill,
} from './utils/webrtc/index.js'

import '@nextcloud/dialogs/style.css'
// Leaflet icon patch
import 'leaflet/dist/leaflet.css'
import 'leaflet-defaulticon-compatibility/dist/leaflet-defaulticon-compatibility.webpack.css' // Re-uses images from ~leaflet package
import 'leaflet-defaulticon-compatibility'

// CSP config for webpack dynamic chunk loading
__webpack_nonce__ = getCSPNonce()

// Correct the root of the app for chunk loading
// OC.linkTo matches the apps folders
// OC.generateUrl ensure the index.php (or not)
// We do not want the index.php since we're loading files
__webpack_public_path__ = generateFilePath('spreed', '', 'js/')

window.store = store

if (!window.OCA.Talk) {
	window.OCA.Talk = reactive({})
}

const router = createTalkRouter()
const tokenStore = useTokenStore(pinia)

let speakerTimeline = null
let unsubscribeSpeakerTimeline = null

/**
 * @param {object} callParticipantModel participant model
 * @return {string|null} stable key for the participant
 */
function getSpeakerKey(callParticipantModel) {
	return callParticipantModel.attributes.nextcloudSessionId || callParticipantModel.attributes.peerId
}

/**
 * Finds the display name for a participant in the recording call.
 *
 * @param {number|string|undefined|null} attendeeId attendee ID
 * @param {string|undefined|null} fallbackDisplayName display name from signaling
 * @return {string} display name
 */
function findParticipantDisplayName(attendeeId, fallbackDisplayName) {
	if (fallbackDisplayName) {
		return fallbackDisplayName
	}

	if (attendeeId === undefined || attendeeId === null) {
		return t('spreed', 'Unknown speaker')
	}

	const participants = store.getters.participantsList(tokenStore.token)
	return participants.find((participant) => participant.attendeeId === Number(attendeeId))?.displayName ?? t('spreed', 'Unknown speaker')
}

/**
 * Creates a speaker timeline segment and resolves the name as late as possible.
 *
 * @param {object} activeSpeaker active speaker metadata
 * @param {number} end segment end time
 * @return {object} speaker timeline segment
 */
function getSpeakerTimelineSegment(activeSpeaker, end) {
	return {
		start: activeSpeaker.start,
		end,
		attendeeId: activeSpeaker.attendeeId === undefined ? undefined : Number(activeSpeaker.attendeeId),
		peerId: activeSpeaker.peerId,
		nextcloudSessionId: activeSpeaker.nextcloudSessionId,
		displayName: findParticipantDisplayName(activeSpeaker.attendeeId, activeSpeaker.displayName),
	}
}

/**
 * @param {string} key speaker key
 * @param {number} end segment end time
 */
function closeSpeakerSegment(key, end) {
	const activeSpeaker = speakerTimeline?.active[key]
	if (!activeSpeaker) {
		return
	}

	speakerTimeline.segments.push(getSpeakerTimelineSegment(activeSpeaker, end))
	delete speakerTimeline.active[key]
}

/**
 * @param {object} callParticipantModel participant model
 */
function updateSpeakerName(callParticipantModel) {
	const key = getSpeakerKey(callParticipantModel)
	if (!key || !speakerTimeline?.active[key]) {
		return
	}

	speakerTimeline.active[key].displayName = callParticipantModel.attributes.name
	speakerTimeline.active[key].nextcloudSessionId = callParticipantModel.attributes.nextcloudSessionId
}

/**
 * @param {object} callParticipantModel participant model
 * @param {boolean} speaking whether the participant is speaking
 */
function handleParticipantSpeaking(callParticipantModel, speaking) {
	if (!speakerTimeline) {
		return
	}

	const key = getSpeakerKey(callParticipantModel)
	if (!key) {
		return
	}

	const now = Date.now() / 1000 - speakerTimeline.startedAt
	if (speaking) {
		speakerTimeline.active[key] = {
			start: now,
			peerId: callParticipantModel.attributes.peerId,
			nextcloudSessionId: callParticipantModel.attributes.nextcloudSessionId,
			displayName: callParticipantModel.attributes.name,
		}
		return
	}

	updateSpeakerName(callParticipantModel)
	closeSpeakerSegment(key, now)
}

/**
 * @param {object} callParticipantModel participant model
 */
function subscribeParticipantModel(callParticipantModel) {
	const handleSpeaking = (speaking) => handleParticipantSpeaking(callParticipantModel, speaking)
	const handleName = () => updateSpeakerName(callParticipantModel)

	callParticipantModel.on('change:speaking', handleSpeaking)
	callParticipantModel.on('change:name', handleName)

	speakerTimeline.unsubscribe.push(() => {
		callParticipantModel.off('change:speaking', handleSpeaking)
		callParticipantModel.off('change:name', handleName)
	})

	if (callParticipantModel.attributes.speaking) {
		handleParticipantSpeaking(callParticipantModel, true)
	}
}

/**
 * Starts collecting speaker activity metadata for the recording.
 */
function startSpeakerTimeline() {
	if (unsubscribeSpeakerTimeline) {
		unsubscribeSpeakerTimeline()
	}

	speakerTimeline = {
		version: 1,
		startedAt: Date.now() / 1000,
		segments: [],
		active: {},
		unsubscribe: [],
	}

	callParticipantCollection.callParticipantModels.forEach(subscribeParticipantModel)

	const handleAddParticipant = (callParticipantModel) => subscribeParticipantModel(callParticipantModel)
	const handleRemoveParticipant = (callParticipantModel) => {
		const key = getSpeakerKey(callParticipantModel)
		if (key) {
			closeSpeakerSegment(key, Date.now() / 1000 - speakerTimeline.startedAt)
		}
	}
	callParticipantCollection.on('add', handleAddParticipant)
	callParticipantCollection.on('remove', handleRemoveParticipant)

	unsubscribeSpeakerTimeline = () => {
		callParticipantCollection.off('add', handleAddParticipant)
		callParticipantCollection.off('remove', handleRemoveParticipant)
		speakerTimeline?.unsubscribe.forEach((unsubscribe) => unsubscribe())
	}
}

/**
 * Stops collecting speaker activity metadata and returns the timeline.
 *
 * @return {object|null} speaker timeline
 */
function stopSpeakerTimeline() {
	if (!speakerTimeline) {
		return null
	}

	const now = Date.now() / 1000 - speakerTimeline.startedAt
	Object.values(speakerTimeline.active).forEach((activeSpeaker) => {
		speakerTimeline.segments.push(getSpeakerTimelineSegment(activeSpeaker, now))
	})

	if (unsubscribeSpeakerTimeline) {
		unsubscribeSpeakerTimeline()
		unsubscribeSpeakerTimeline = null
	}

	const timeline = {
		version: speakerTimeline.version,
		startedAt: speakerTimeline.startedAt,
		segments: speakerTimeline.segments,
	}
	speakerTimeline = null
	return timeline
}

const instance = createApp(RecordingApp)
	.use(pinia)
	.use(store)
	.use(router)
	.use(NextcloudGlobalsVuePlugin)
	.mount('#content')

// make the instance available to global components that might run on the same page
OCA.Talk.instance = instance

// Expose functions to be called by the recording server
OCA.Talk.signalingGetSettingsForRecording = signalingGetSettingsForRecording
OCA.Talk.signalingJoinCallForRecording = signalingJoinCallForRecording
OCA.Talk.signalingKill = signalingKill
OCA.Talk.startSpeakerTimeline = startSpeakerTimeline
OCA.Talk.stopSpeakerTimeline = stopSpeakerTimeline

export default instance
