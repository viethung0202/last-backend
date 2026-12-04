import { signUpload } from './upload.controller';

describe('signUpload', () => {
  // example from Cloudinary's "Generating authentication signatures" docs
  it('matches the documented signature', () => {
    expect(signUpload({ timestamp: 1315060510, public_id: 'sample_image', eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop' }, 'abcd')).toBe(
      'bfd09f95f331f558cbd1320e67aa8d488770583e',
    );
  });
});
