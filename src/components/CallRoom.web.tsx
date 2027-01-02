import '@livekit/components-styles';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LiveKitRoom, RoomAudioRenderer, VideoTrack, isTrackReference, useLocalParticipant, useTracks } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { useTranslation } from 'react-i18next';
import { CallButton, CallLayout } from '@/components/CallLayout';
import type { CallRoomProps } from '@/components/call-room.types';
import { useVideoFit } from '@/lib/video-fit';

function Stage({ onHangup, name, avatarPath, seed, myName, children, chat, onAddMinutes }: { onHangup: () => void } & Pick<CallRoomProps, 'name' | 'avatarPath' | 'seed' | 'myName' | 'children' | 'chat' | 'onAddMinutes'>) {
  const { t } = useTranslation();
  const [chatOpen, setChatOpen] = useState(false);
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = useLocalParticipant();
  const refs = useTracks([Track.Source.Camera, Track.Source.ScreenShare]).filter(isTrackReference);
  const theirScreen = refs.find((x) => !x.participant.isLocal && x.source === Track.Source.ScreenShare);
  const remote = theirScreen ?? refs.find((x) => !x.participant.isLocal && x.source === Track.Source.Camera);
  const local = refs.find((x) => x.participant.isLocal && x.source === Track.Source.Camera);
  const videoFit = useVideoFit(remote?.publication);
  const video = { width: '100%', height: '100%', objectFit: theirScreen ? 'contain' : videoFit.fit } as const;
  const status = theirScreen ? t('calls.theirScreen', { name }) : isScreenShareEnabled ? t('calls.sharing') : undefined;
  return (
    <CallLayout
      name={name}
      seed={seed}
      avatarPath={avatarPath}
      myName={myName}
      status={status}
      remote={
        remote ? (
          <View style={StyleSheet.absoluteFill} onLayout={videoFit.onLayout}>
            <VideoTrack trackRef={remote} style={video} />
          </View>
        ) : null
      }
      local={
        local && isCameraEnabled ? (
          <View style={StyleSheet.absoluteFill}>
            <VideoTrack trackRef={local} style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }} />
          </View>
        ) : null
      }
      timer={children}
      chat={chat}
      chatOpen={chatOpen}
      controls={
        <>
          <CallButton icon={isMicrophoneEnabled ? 'mic' : 'mic-off'} label={isMicrophoneEnabled ? t('calls.micOff') : t('calls.micOn')} tone={isMicrophoneEnabled ? 'glass' : 'light'} onPress={() => void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)} />
          <CallButton icon={isCameraEnabled ? 'videocam' : 'videocam-off'} label={isCameraEnabled ? t('calls.camOff') : t('calls.camOn')} tone={isCameraEnabled ? 'glass' : 'light'} onPress={() => void localParticipant.setCameraEnabled(!isCameraEnabled)} />
          <CallButton icon="desktop-outline" label={isScreenShareEnabled ? t('calls.screenStop') : t('calls.screenShare')} tone={isScreenShareEnabled ? 'light' : 'glass'} onPress={() => void localParticipant.setScreenShareEnabled(!isScreenShareEnabled).catch(() => {})} />
          {chat ? <CallButton icon="chatbubble" label={t('calls.chat')} tone={chatOpen ? 'light' : 'glass'} onPress={() => setChatOpen((v) => !v)} /> : null}
          <CallButton icon="call" label={t('calls.hangup')} tone="danger" wide rotate onPress={onHangup} />
        </>
      }
    />
  );
}

/** Web: stessa stanza del telefono (video, tua anteprima, minuti, chat e file), con in più la condivisione schermo. */
export function CallRoom({ serverUrl, token, onDisconnected, onHangup, name, avatarPath, seed, myName, children, chat, onAddMinutes }: CallRoomProps) {
  return (
    <View style={{ flex: 1 }}>
      <LiveKitRoom serverUrl={serverUrl} token={token} connect audio video onDisconnected={onDisconnected} style={{ flex: 1, display: 'flex' }}>
        <Stage onHangup={onHangup} name={name} avatarPath={avatarPath} seed={seed} myName={myName} chat={chat} onAddMinutes={onAddMinutes}>
          {children}
        </Stage>
        <RoomAudioRenderer />
      </LiveKitRoom>
    </View>
  );
}
