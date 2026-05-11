<!--
  - SPDX-FileCopyrightText: 2019 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->
<script lang="ts" setup>
import { emit } from '@nextcloud/event-bus'
import { t } from '@nextcloud/l10n'
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useStore } from 'vuex'
import CallFailedDialog from '../components/CallView/CallFailedDialog.vue'
import CallView from '../components/CallView/CallView.vue'
import ChatView from '../components/ChatView.vue'
import LobbyScreen from '../components/LobbyScreen.vue'
import PollViewer from '../components/PollViewer/PollViewer.vue'
import RecordingFileEditDialog from '../components/Recording/RecordingFileEditDialog.vue'
import TopBar from '../components/TopBar/TopBar.vue'
import { useIsInCall } from '../composables/useIsInCall.js'
import { EventBus } from '../services/EventBus.ts'
import { useActorStore } from '../stores/actor.ts'

const props = defineProps<{
	token: string
}>()

const store = useStore()
const isInCall = useIsInCall()
const router = useRouter()
const route = useRoute()
const actorStore = useActorStore()
const editRecordingFileId = ref<number | null>(null)
const notificationTimestamp = ref<number | null>(null)
const projectCallNotStarted = ref(false)
let projectGuestJoinRetryInterval: ReturnType<typeof setInterval> | null = null

const isInLobby = computed(() => store.getters.isInLobby)
const connectionFailed = computed(() => store.getters.connectionFailed(props.token))
const conversation = computed(() => store.getters.conversation(props.token))
const isProjectGuest = computed(() => !!conversation.value?.isProjectGuest)
const showProjectGuestWaiting = computed(() => isProjectGuest.value || projectCallNotStarted.value)

/**
 * Show the project guest waiting screen when backend rejects joining before the call starts.
 *
 * @param payload Event payload
 */
function handleProjectCallNotStarted(payload: unknown) {
	const token = typeof payload === 'object' && payload !== null && 'token' in payload && typeof payload.token === 'string'
		? payload.token
		: null
	if (token === props.token) {
		projectCallNotStarted.value = true
		startProjectGuestJoinRetry()
	}
}

/** Retry joining until the project call is active. */
function startProjectGuestJoinRetry() {
	if (projectGuestJoinRetryInterval !== null) {
		return
	}

	projectGuestJoinRetryInterval = setInterval(() => {
		store.dispatch('joinConversation', { token: props.token })
	}, 10_000)
}

/** Stop retrying project guest admission. */
function stopProjectGuestJoinRetry() {
	if (projectGuestJoinRetryInterval === null) {
		return
	}

	clearInterval(projectGuestJoinRetryInterval)
	projectGuestJoinRetryInterval = null
}

EventBus.on('project-call-not-started', handleProjectCallNotStarted)
onBeforeUnmount(() => {
	EventBus.off('project-call-not-started', handleProjectCallNotStarted)
	stopProjectGuestJoinRetry()
})

watch(() => props.token, () => {
	projectCallNotStarted.value = false
	stopProjectGuestJoinRetry()
})

watch(conversation, (conversation) => {
	if (conversation) {
		projectCallNotStarted.value = false
		stopProjectGuestJoinRetry()
	}
})

watch(isInLobby, (isInLobby) => {
	// User is now blocked by the lobby
	if (isInLobby && isInCall.value) {
		store.dispatch('leaveCall', {
			token: props.token,
			participantIdentifier: actorStore.participantIdentifier,
		})
	}
})

onMounted(() => {
	watchEffect(() => {
		if (route.hash === '#direct-call') {
			emit('talk:media-settings:show', '')
			router.replace({ hash: '' })
		} else if (route.hash === '#settings') {
			emit('show-conversation-settings', { token: props.token })
			router.replace({ hash: '' })
		}

		const fileId = Number(route.query.editRecordingFileId)
		const timestamp = Number(route.query.notificationTimestamp)
		if (Number.isInteger(fileId) && fileId > 0 && Number.isInteger(timestamp) && timestamp > 0) {
			editRecordingFileId.value = fileId
			notificationTimestamp.value = timestamp
		}
	})
})

/**
 * Close the edit dialog and remove notification parameters from the URL.
 */
function closeRecordingFileEditDialog() {
	editRecordingFileId.value = null
	notificationTimestamp.value = null
	const query = { ...route.query }
	delete query.editRecordingFileId
	delete query.notificationTimestamp
	router.replace({ query })
}
</script>

<template>
	<div class="main-view">
		<LobbyScreen v-if="isInLobby" />
		<template v-else>
			<TopBar :isInCall="isInCall" />
			<CallView v-if="isInCall" :token="token" />
			<div v-else-if="showProjectGuestWaiting" class="project-guest-waiting">
				<h2>{{ t('spreed', 'Waiting for the project call to start') }}</h2>
				<p>{{ t('spreed', 'You can join this project conversation only while a call is active.') }}</p>
			</div>
			<ChatView v-else />
			<PollViewer />
			<CallFailedDialog v-if="connectionFailed" :token="token" />
			<RecordingFileEditDialog
				v-if="editRecordingFileId !== null && notificationTimestamp !== null"
				:token="token"
				:fileId="editRecordingFileId"
				:timestamp="notificationTimestamp"
				@close="closeRecordingFileEditDialog"
				@shared="closeRecordingFileEditDialog" />
		</template>
	</div>
</template>

<style lang="scss" scoped>
.main-view {
	height: 100%;
	width: 100%;
	display: flex;
	flex-grow: 1;
	flex-direction: column;
	align-content: space-between;
	position: relative;
}

.project-guest-waiting {
	display: flex;
	flex: 1;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: calc(var(--default-grid-baseline) * 2);
	padding: calc(var(--default-grid-baseline) * 4);
	text-align: center;

	h2 {
		font-size: 1.4rem;
		font-weight: 600;
	}

	p {
		max-width: 420px;
		color: var(--color-text-maxcontrast);
	}
}
</style>
