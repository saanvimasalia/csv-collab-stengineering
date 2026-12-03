import { MAX_UPLOAD_BYTES, checkHeader, missingColumns, parseHeaderLine, precheckFile } from './csvPrecheck';

describe('precheckFile', () => {
  it('accepts a normal .csv file', () => expect(precheckFile({ name: 'data.csv', size: 100 })).toBeNull());
  it('accepts upper-case extensions', () => expect(precheckFile({ name: 'DATA.CSV', size: 100 })).toBeNull());
  it.each(['notes.txt', 'data.csv.exe', 'data', 'data.xlsx'])('rejects %s', (name) =>
    expect(precheckFile({ name, size: 100 })).toMatch(/Only \.csv/),
  );
  it('rejects empty files', () => expect(precheckFile({ name: 'a.csv', size: 0 })).toMatch(/empty/));
  it('rejects files over the limit but accepts exactly the limit', () => {
    expect(precheckFile({ name: 'a.csv', size: MAX_UPLOAD_BYTES + 1 })).toMatch(/limit/);
    expect(precheckFile({ name: 'a.csv', size: MAX_UPLOAD_BYTES })).toBeNull();
  });
});

describe('header parsing', () => {
  it('parses quoted names and strips a BOM', () => {
    expect(parseHeaderLine('﻿"postId","id","name","email","body"\r\n"1","1"')).toEqual([
      'postId',
      'id',
      'name',
      'email',
      'body',
    ]);
  });

  it('finds missing columns case-insensitively', () => {
    expect(missingColumns(['POSTID', 'Id', 'name', 'email', 'body'])).toEqual([]);
    expect(missingColumns(['postId', 'name'])).toEqual(['id', 'email', 'body']);
  });

  it('checkHeader reads a file and explains what is missing', async () => {
    const ok = new Blob(['postId,id,name,email,body\n1,1,a,b@c.co,d\n']);
    expect(await checkHeader(ok)).toBeNull();
    const bad = new Blob(['a,b,c\n1,2,3\n']);
    expect(await checkHeader(bad)).toMatch(/Missing required column\(s\): postId, id, name, email, body/);
  });
});
