propose a plan to create a nodejs express application.  this application will be used to implement a dicomweb server so please add a router for stow-rs, qido-rs and wado-rs

please proceed with implementing your plan with stubbed endpoints

please only have endpoints for the following
- stow-rs POST /studies/:studyInstanceUID
- qido-rs GET /studies
- qido-rs GET /studies/:studyInstanceUID/series
- wado-rs GET /studies/:studyInstanceUID/series/:seriesInstanceUID/instances/:sopInstanceUID

please add a global variable "dicomRootFolder" which is hard coded to /tmp/dicom where all dicom files will be stored

propose a plan to implement the stow-rs POST /studies/:studyInstanceUID endpoint by parsing the DICOM file, extracting the study instance uid, series instance uid and sop instance uid parameters.  Once these are extracted, build a file path to store the DICOM P10 file that looks like this: "$dicomRootFolder/$studyInstanceUID/$seriesInstanceUid/$sopInstanceUID

the root uri for stow endpoints should be /stow not /wado
the root uri for qido endpoints should be /qido not /wado

create a stow-rs cli that will take as input a directory with dicom p10 files in it and upload the DICOM files via to a stow-rs POST /studies/:studyInstanceUID endpoint.  The base uri of the DICOMweb stow-r server is Do not write any test code for this
