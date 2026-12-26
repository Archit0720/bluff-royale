export const FREE_AVATARS = [
  { id: 'fox', label: 'Fox', emoji: '🦊', color: '#d97732' },
  { id: 'tiger', label: 'Tiger', emoji: '🐯', color: '#d95d39' },
  { id: 'panda', label: 'Panda', emoji: '🐼', color: '#586a70' },
  { id: 'wolf', label: 'Wolf', emoji: '🐺', color: '#566178' },
  { id: 'owl', label: 'Owl', emoji: '🦉', color: '#7a5a37' },
  { id: 'cat', label: 'Cat', emoji: '🐱', color: '#bb6c54' },
  { id: 'dog', label: 'Dog', emoji: '🐶', color: '#a7663b' },
  { id: 'dragon', label: 'Dragon', emoji: '🐉', color: '#26795b' },
  { id: 'robot', label: 'Robot', emoji: '🤖', color: '#426782' },
  { id: 'alien', label: 'Alien', emoji: '👽', color: '#4b8c5b' },
  { id: 'ninja', label: 'Ninja', emoji: '🥷', color: '#564b81' },
  { id: 'crown', label: 'Crown', emoji: '👑', color: '#8a6d28' },
] as const;

export type AvatarId = (typeof FREE_AVATARS)[number]['id'];
