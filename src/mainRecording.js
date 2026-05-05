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

function findParticipantDisplayName(attendeeId) {
	const participants = store.getters.participantsList(tokenStore.token)
	return participants.find((participant) => participant.attendeeId === Number(attendeeId))?.displayName ?? t('spreed', 'Unknown speaker')
}

function startSpeakerTimeline() {
	if (unsubscribeSpeakerTimeline) {
		unsubscribeSpeakerTimeline()
	}

	speakerTimeline = {
		version: 1,
		startedAt: Date.now() / 1000,
		segments: [],
		active: {},
	}

	unsubscribeSpeakerTimeline = store.subscribe((mutation) => {
		if (mutation.type !== 'setSpeaking' || !speakerTimeline) {
			return
		}

		const { attendeeId, speaking } = mutation.payload
		const now = Date.now() / 1000 - speakerTimeline.startedAt
		const key = String(attendeeId)

		if (speaking) {
			speakerTimeline.active[key] = {
				start: now,
				displayName: findParticipantDisplayName(attendeeId),
			}
			return
		}

		const activeSpeaker = speakerTimeline.active[key]
		if (!activeSpeaker) {
			return
		}

		speakerTimeline.segments.push({
			start: activeSpeaker.start,
			end: now,
			displayName: activeSpeaker.displayName,
		})
		delete speakerTimeline.active[key]
	})
}

function stopSpeakerTimeline() {
	if (!speakerTimeline) {
		return null
	}

	const now = Date.now() / 1000 - speakerTimeline.startedAt
	Object.values(speakerTimeline.active).forEach((activeSpeaker) => {
		speakerTimeline.segments.push({
			start: activeSpeaker.start,
			end: now,
			displayName: activeSpeaker.displayName,
		})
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
