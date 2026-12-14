{
  'variables': {
    'variables': {
      'given%': '<!(exit 1)',
      'default%': '<!(echo default)',
    },
    'given%': '<(given)',
    'default%': '<(default)',
  },
  'targets': [
    {
      'target_name': 'test',
      'type': 'static_library',
      'defines': [
        'GIVEN=<(given)',
        'DEFAULT=<(default)',
      ],
    },
  ],
}
