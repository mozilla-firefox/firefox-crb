{
  'targets': [
    {
      'target_name': 'test',
      'type': 'static_library',
      'defines': [
        'TEST_MSVS_VERSION=<!(echo "$GYP_MSVS_VERSION")',
      ],
    },
  ],
}
